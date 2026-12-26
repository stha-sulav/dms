import {
  DynamoDBClient,
  GetItemCommand,
  UpdateItemCommand,
} from "@aws-sdk/client-dynamodb";
import {
  isUuid,
  parseReportJob,
  str,
  verifiedJobDigest,
} from "../report-job.mjs";

const db = new DynamoDBClient({});
const ref = (patientId, reportId) => ({
  TableName: "dms-report-requests",
  Key: { patientId: str(patientId), reportId: str(reportId) },
});
async function inspect(key) {
  try {
    const { Item } = await db.send(
      new GetItemCommand({ ...key, ConsistentRead: true }),
    );
    return Item;
  } catch {
    throw Error("Report status lookup failed");
  }
}
export async function handler(event, context) {
  if (event?.dryRun === true && !event.Records) {
    const item = await inspect(ref("demo-patient-04", "demo-report-06"));
    const status = item?.status?.S ?? "MISSING";
    const demo = item?.demo?.BOOL === true;
    return {
      mode: "DRY_RUN",
      status,
      demo,
      eligible: demo && status === "Processing",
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

  const job = parseReportJob(record.body);
  if (!job || !isUuid(job.patientId) || !isUuid(job.reportId))
    return { result: "Ignored" };
  const key = ref(job.patientId, job.reportId);
  const item = await inspect(key);
  const digest = verifiedJobDigest(job, item);
  if (!digest || item.demo?.BOOL === true) return { result: "Ignored" };
  if (item.status?.S !== "Processing")
    return { result: `Unchanged ${item.status?.S}` };

  // Enable only when the owner has verified that the DLQ accepts trusted
  // redrive and that untrusted principals cannot send or invoke this handler.
  if (process.env.REPORT_DLQ_TERMINAL_ENABLED !== "true")
    throw Error("Automatic report failure is disabled");

  try {
    await db.send(
      new UpdateItemCommand({
        ...key,
        ConditionExpression:
          "#s=:processing AND (#d=:mode OR attribute_not_exists(#d)) AND authorizationDigest=:digest",
        UpdateExpression:
          "SET #s=:failed, failureReason=:reason, updatedAt=:now, failedAt=:now",
        ExpressionAttributeNames: { "#s": "status", "#d": "demo" },
        ExpressionAttributeValues: {
          ":processing": str("Processing"),
          ":mode": { BOOL: false },
          ":digest": str(digest),
          ":failed": str("Failed"),
          ":reason": str("EXPORT_RETRIES_EXHAUSTED"),
          ":now": str(new Date().toISOString()),
        },
      }),
    );
  } catch (error) {
    if (error.name !== "ConditionalCheckFailedException")
      throw Error("Report failure update failed");
    const current = await inspect(key);
    if (!verifiedJobDigest(job, current)) return { result: "Ignored" };
    if (["Ready", "Failed"].includes(current.status?.S))
      return { result: `Unchanged ${current.status.S}` };
    throw Error("Unexpected request state");
  }
  return { result: "Failed" };
}
