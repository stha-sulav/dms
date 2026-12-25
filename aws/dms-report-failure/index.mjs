import {
  DynamoDBClient,
  GetItemCommand,
  UpdateItemCommand,
} from "@aws-sdk/client-dynamodb";
import { reportPatientAccess } from "../report-patient-scope.mjs";

const db = new DynamoDBClient({});
const demoPatient = "demo-patient-04";
const uuid =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const ref = (patientId, reportId) => ({
  TableName: "dms-report-requests",
  Key: { patientId: { S: patientId }, reportId: { S: reportId } },
});
async function inspect(key, expectedDemo) {
  let item;
  try {
    ({ Item: item } = await db.send(
      new GetItemCommand({ ...key, ConsistentRead: true }),
    ));
  } catch {
    throw Error("Report status lookup failed");
  }
  const status = item?.status?.S ?? "MISSING";
  const demo = item?.demo?.BOOL === true;
  const matchesMode =
    item !== undefined &&
    (item.demo?.BOOL === expectedDemo ||
      (!expectedDemo && item.demo === undefined));
  return {
    status,
    demo,
    eligible: matchesMode && status === "Processing",
    matchesMode,
  };
}
export async function handler(event, context) {
  if (event?.dryRun === true && !event.Records) {
    const { status, demo, eligible } = await inspect(
      ref(demoPatient, "demo-report-06"),
      true,
    );
    return {
      mode: "DRY_RUN",
      status,
      demo,
      eligible,
      writes: 0,
    };
  }
  const account = context.invokedFunctionArn.split(":")[4];
  const record = event?.Records?.[0];
  if (
    event?.Records?.length !== 1 ||
    record?.eventSource !== "aws:sqs" ||
    record.eventSourceARN !== `arn:aws:sqs:us-east-1:${account}:dms-report-dlq`
  )
    throw Error("Expected one report DLQ record");
  let body;
  try {
    body = JSON.parse(record.body);
  } catch {
    throw Error("Invalid JSON");
  }
  const { patientId, reportId } = body ?? {};
  if (typeof patientId !== "string" || typeof reportId !== "string")
    throw Error("Invalid report IDs");
  const demo =
    patientId === demoPatient && /^demo-report-[0-9]{2,8}$/.test(reportId);
  if (!demo && !(uuid.test(patientId) && uuid.test(reportId)))
    throw Error("Invalid report IDs");
  if (reportPatientAccess(patientId) !== "allowed")
    throw Error("Report patient scope denied");
  const key = ref(patientId, reportId);
  let result = "Failed";
  try {
    await db.send(
      new UpdateItemCommand({
        ...key,
        ConditionExpression: `#s = :processing AND ${
          demo ? "#d = :mode" : "(#d = :mode OR attribute_not_exists(#d))"
        }`,
        UpdateExpression:
          "SET #s = :failed, failureReason = :reason, updatedAt = :now, failedAt = :now",
        ExpressionAttributeNames: { "#s": "status", "#d": "demo" },
        ExpressionAttributeValues: {
          ":processing": { S: "Processing" },
          ":mode": { BOOL: demo },
          ":failed": { S: "Failed" },
          ":reason": { S: "EXPORT_RETRIES_EXHAUSTED" },
          ":now": { S: new Date().toISOString() },
        },
      }),
    );
  } catch (error) {
    if (error.name !== "ConditionalCheckFailedException")
      throw Error("Report failure update failed");
    const current = await inspect(key, demo);
    if (!current.matchesMode || !["Ready", "Failed"].includes(current.status))
      throw Error("Unexpected request state");
    result = `Unchanged ${current.status}`;
  }
  console.info({ messageId: record.messageId, result });
  return { result };
}
