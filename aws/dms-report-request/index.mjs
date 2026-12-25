import {
  DynamoDBClient,
  PutItemCommand,
  GetItemCommand,
  UpdateItemCommand,
} from "@aws-sdk/client-dynamodb";
import { SQSClient, SendMessageCommand } from "@aws-sdk/client-sqs";
import { reportPatientAccess } from "../report-patient-scope.mjs";
const db = new DynamoDBClient({});
const queue = new SQSClient({ maxAttempts: 1 });
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const reply = (statusCode, data) => ({
  statusCode,
  headers: { "content-type": "application/json", "cache-control": "no-store" },
  body: JSON.stringify(data),
});
const str = (S) => ({ S });
export async function handler(event) {
  const {
    TABLE_NAME: TableName,
    QUEUE_URL: QueueUrl,
    LIVE,
    APP_ROLE_ARN,
  } = process.env;
  if (event.routeKey !== "POST /reports" || event.isBase64Encoded)
    return reply(400, { error: "Invalid request" });
  if (LIVE === "true") {
    const caller = event.requestContext?.authorizer?.iam?.userArn;
    const prefix = APP_ROLE_ARN?.replace(":iam:", ":sts:").replace(
      ":role/",
      ":assumed-role/",
    );
    if (
      !prefix ||
      !prefix.includes(":assumed-role/") ||
      !caller?.startsWith(prefix + "/")
    )
      return reply(403, { error: "Forbidden" });
    if (!TableName || !QueueUrl)
      return reply(503, { error: "Missing configuration" });
  }
  let body;
  try {
    body = JSON.parse(event.body);
  } catch {
    return reply(400, { error: "Invalid JSON" });
  }
  const { patientId, reportId } = body ?? {};
  if (
    ![patientId, reportId].every(
      (x) => typeof x === "string" && uuid.test(x),
    ) ||
    Object.keys(body).length !== 2
  )
    return reply(400, { error: "Expected two lowercase UUIDs" });
  const now = Date.now(),
    end = new Date(now).toISOString(),
    start = new Date(now - 7 * 86400000).toISOString();
  if (LIVE !== "true")
    return reply(200, {
      mode: "DRY_RUN",
      rangeStart: start,
      rangeEnd: end,
      writes: 0,
      messages: 0,
    });
  const access = reportPatientAccess(patientId);
  if (access === "misconfigured")
    return reply(503, { error: "Missing or invalid configuration" });
  if (access === "forbidden") return reply(403, { error: "Forbidden" });

  const Key = { patientId: str(patientId), reportId: str(reportId) };
  const base = { TableName, Key };
  const result = (status) =>
    reply(status === "Processing" ? 202 : 200, { reportId, status });
  try {
    try {
      await db.send(
        new PutItemCommand({
          TableName,
          Item: {
            ...Key,
            status: str("Processing"),
            rangeStart: str(start),
            rangeEnd: str(end),
            createdAt: str(end),
            updatedAt: str(end),
            dispatch: str("Pending"),
          },
          ConditionExpression: "attribute_not_exists(reportId)",
        }),
      );
    } catch (e) {
      if (e.name !== "ConditionalCheckFailedException") throw e;
      const { Item } = await db.send(
        new GetItemCommand({ ...base, ConsistentRead: true }),
      );
      const status = Item?.status?.S;
      if (
        status === "Ready" ||
        status === "Failed" ||
        (status === "Processing" && Item.dispatch?.S === "Sent")
      )
        return result(status);
      return reply(503, { error: "Dispatch unconfirmed", reportId });
    }
    let state = "Sent";
    try {
      await queue.send(
        new SendMessageCommand({
          QueueUrl,
          MessageBody: JSON.stringify({ patientId, reportId }),
        }),
      );
    } catch (e) {
      state = [
        "AccessDeniedException",
        "AccessDenied",
        "QueueDoesNotExist",
        "InvalidAddress",
        "InvalidMessageContents",
      ].includes(e.name)
        ? "Rejected"
        : "Unknown";
      console.error("Dispatch", state, e.name);
    }
    const failed = state === "Rejected";
    await db
      .send(
        new UpdateItemCommand({
          ...base,
          ConditionExpression: "#s=:processing AND dispatch=:pending",
          UpdateExpression:
            "SET dispatch=:d, updatedAt=:t" +
            (failed ? ", #s=:failed, failureReason=:why, failedAt=:t" : ""),
          ExpressionAttributeNames: { "#s": "status" },
          ExpressionAttributeValues: {
            ":processing": str("Processing"),
            ":pending": str("Pending"),
            ":d": str(state),
            ":t": str(new Date().toISOString()),
            ...(failed
              ? { ":failed": str("Failed"), ":why": str("DISPATCH_REJECTED") }
              : {}),
          },
        }),
      )
      .catch((e) => {
        if (e.name !== "ConditionalCheckFailedException") throw e;
      });
    return state === "Sent"
      ? result("Processing")
      : reply(503, {
          reportId,
          error: failed ? "Dispatch rejected" : "Dispatch unconfirmed",
        });
  } catch (e) {
    console.error("Request error", e.name);
    return reply(503, {
      reportId,
      error: "Check existing report before retrying",
    });
  }
}
