import { randomUUID } from "node:crypto";
import { parseReportCompletionEvent } from "../report-completion-event.mjs";

const reportTable = "dms-report-requests";
const scheduledSource = "aws.events";
const scheduledType = "Scheduled Event";
const checkpointKey = {
  patientId: { S: "notification-reconciliation" },
  reportId: { S: "report-ready" },
};
const maxPages = 10;
const maxPageSize = 10;
const dynamoTimeoutMs = 3000;
const connectTimeoutMs = 6000;
const statementTimeoutMs = 5000;
const queryTimeoutMs = 6000;

const sql = `
WITH owner_row AS (
 SELECT user_id FROM public.patient_profiles WHERE id = $1::uuid
), added AS (
 INSERT INTO public.notifications
 (user_id,type,title,message,status,deduplication_key,sent_at)
 SELECT user_id,'SYSTEM','Your report is ready',
 'Open My Reports to download your seven-day report.','SENT',$2,now()
 FROM owner_row ON CONFLICT (deduplication_key) DO NOTHING RETURNING 1
)
SELECT EXISTS(SELECT FROM owner_row) AS found, EXISTS(SELECT FROM added) AS inserted`;

export async function insert(db, patientId, reportId) {
  const {
    rows: [result],
  } = await db.query(sql, [patientId, `report-ready:${patientId}:${reportId}`]);
  if (!result.found) throw new Error("Missing profile");
  return result.inserted ? "INSERTED" : "DUPLICATE";
}

const uuid =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

function reportKey(patientId, reportId) {
  return { patientId: { S: patientId }, reportId: { S: reportId } };
}

function isReady(item, patientId, reportId) {
  return (
    item?.status?.S === "Ready" &&
    item.patientId?.S === patientId &&
    item.reportId?.S === reportId &&
    (item.demo === undefined || item.demo?.BOOL === false)
  );
}

function isCanonicalTime(value) {
  return (
    typeof value === "string" &&
    Number.isFinite(Date.parse(value)) &&
    new Date(value).toISOString() === value
  );
}

function isEligible(item, patientId, reportId, cutoff) {
  const readyAt = item?.updatedAt?.S;
  return (
    typeof patientId === "string" &&
    uuid.test(patientId) &&
    typeof reportId === "string" &&
    uuid.test(reportId) &&
    isReady(item, patientId, reportId) &&
    item.fileKey?.S === `task2/reports/${patientId}/${reportId}.csv` &&
    isCanonicalTime(readyAt) &&
    readyAt >= cutoff
  );
}

function databaseConfigured(env) {
  return ["DB_HOST", "DB_NAME", "DB_USER", "DB_PASSWORD"].every(
    (key) => env[key],
  );
}

async function openDatabase(env, options) {
  const { default: pg } = await import("pg");
  const db = new pg.Client({
    host: env.DB_HOST,
    port: Number(env.DB_PORT || 5432),
    database: env.DB_NAME,
    user: env.DB_USER,
    password: env.DB_PASSWORD,
    ssl: { rejectUnauthorized: true },
    connectionTimeoutMillis: connectTimeoutMs,
    statement_timeout: statementTimeoutMs,
    ...options,
  });
  if (options) {
    // pg can emit connection errors between statements. Keep provider details
    // out of logs; failed queries are counted by reconciliation.
    db.on("error", () => {});
  }
  try {
    await db.connect();
    return db;
  } catch (error) {
    await db.end().catch(() => {});
    throw error;
  }
}

function validateSchedule(event, arn) {
  const rule = /^arn:aws:events:([a-z0-9-]+):(\d{12}):rule\/[\w.-]+$/.exec(
    arn ?? "",
  );
  if (
    !rule ||
    event?.version !== "0" ||
    event?.source !== scheduledSource ||
    event["detail-type"] !== scheduledType ||
    event.region !== rule[1] ||
    event.account !== rule[2] ||
    !Array.isArray(event.resources) ||
    event.resources.length !== 1 ||
    event.resources[0] !== arn ||
    !event.detail ||
    typeof event.detail !== "object" ||
    Array.isArray(event.detail) ||
    Object.keys(event.detail).length !== 0 ||
    Object.hasOwn(event, "Records")
  )
    throw new Error("Invalid scheduled notification event");
}

function notificationCutoff(env, errorMessage) {
  const cutoff = env.REPORT_RECONCILE_CUTOFF;
  if (
    env.REPORT_RECONCILE_SCOPE !== "synthetic" ||
    !isCanonicalTime(cutoff) ||
    !databaseConfigured(env)
  )
    throw new Error(errorMessage);
  return cutoff;
}

async function openReportStore() {
  const { DynamoDBClient, GetItemCommand, ScanCommand, UpdateItemCommand } =
    await import("@aws-sdk/client-dynamodb");
  const dynamo = new DynamoDBClient({ maxAttempts: 1 });
  const send = (command) =>
    dynamo.send(command, { abortSignal: AbortSignal.timeout(dynamoTimeoutMs) });
  const get = async (Key) =>
    (
      await send(
        new GetItemCommand({
          TableName: reportTable,
          Key,
          ConsistentRead: true,
        }),
      )
    ).Item;
  return {
    get,
    send,
    ScanCommand,
    UpdateItemCommand,
    close: () => dynamo.destroy(),
  };
}

async function deliverNotification(get, connect, patientId, reportId, cutoff) {
  const confirmed = await get(reportKey(patientId, reportId));
  if (!isEligible(confirmed, patientId, reportId, cutoff)) return "IGNORED";
  return insert(await connect(), patientId, reportId);
}

async function notifyFromCompletion(event, env) {
  const { patientId, reportId } = parseReportCompletionEvent(event);
  if (env.ENABLE_EVENT_INBOX_WRITES !== "true") return { mode: "DISABLED" };
  const cutoff = notificationCutoff(
    env,
    "Invalid event notification configuration",
  );
  const { get, close } = await openReportStore();
  let db;
  try {
    const status = await deliverNotification(
      get,
      async () =>
        (db = await openDatabase(env, { query_timeout: queryTimeoutMs })),
      patientId,
      reportId,
      cutoff,
    );
    return { mode: "EVENT_INBOX", status };
  } catch {
    throw new Error("Event report notification delivery failed");
  } finally {
    await db?.end().catch(() => {});
    close();
  }
}

async function reconcile(event, context, env) {
  validateSchedule(event, env.REPORT_RECONCILE_RULE_ARN);
  if (env.ENABLE_SCHEDULED_WRITES !== "true") return { mode: "DISABLED" };
  if (typeof context?.getRemainingTimeInMillis !== "function")
    throw new Error("Invalid scheduled notification configuration");
  const cutoff = notificationCutoff(
    env,
    "Invalid scheduled notification configuration",
  );
  const { get, send, ScanCommand, UpdateItemCommand, close } =
    await openReportStore();

  let stage = "checkpoint";
  let db;
  try {
    const checkpoint = await get(checkpointKey);
    let revision = checkpoint?.revision?.S;
    let cursor =
      checkpoint?.cutoff?.S === cutoff ? checkpoint.cursor?.M : undefined;
    const totals = { pages: 0, inserted: 0, duplicate: 0, failed: 0 };
    let state = "continued";
    while (totals.pages < maxPages) {
      // Reserve time for scan, checkpoint, optional connection and cleanup,
      // plus a bounded verification and insert for every evaluated item.
      const overhead = 2 * dynamoTimeoutMs + (db ? 0 : connectTimeoutMs) + 2000;
      const limit = Math.min(
        maxPageSize,
        Math.floor(
          (context.getRemainingTimeInMillis() - overhead) /
            (dynamoTimeoutMs + queryTimeoutMs),
        ),
      );
      if (limit < 1) {
        if (totals.pages === 0) throw new Error("Insufficient time for a page");
        break;
      }

      stage = "scan";
      const page = await send(
        new ScanCommand({
          TableName: reportTable,
          ExclusiveStartKey: cursor,
          Limit: limit,
          ProjectionExpression:
            "patientId, reportId, #status, demo, #key, updatedAt",
          FilterExpression:
            "#status = :ready AND updatedAt >= :cutoff AND (attribute_not_exists(demo) OR demo = :no)",
          ExpressionAttributeNames: { "#status": "status", "#key": "fileKey" },
          ExpressionAttributeValues: {
            ":ready": { S: "Ready" },
            ":cutoff": { S: cutoff },
            ":no": { BOOL: false },
          },
        }),
      );
      let connectionFailed = false;
      const connect = async () => {
        if (connectionFailed)
          throw new Error("Database connection unavailable");
        if (db) return db;
        try {
          db = await openDatabase(env, { query_timeout: queryTimeoutMs });
          return db;
        } catch (error) {
          connectionFailed = true;
          throw error;
        }
      };
      for (const item of page.Items ?? []) {
        const patientId = item.patientId?.S;
        const reportId = item.reportId?.S;
        if (!isEligible(item, patientId, reportId, cutoff)) continue;
        try {
          const status = await deliverNotification(
            get,
            connect,
            patientId,
            reportId,
            cutoff,
          );
          if (status !== "IGNORED")
            totals[status === "INSERTED" ? "inserted" : "duplicate"]++;
        } catch {
          totals.failed++;
        }
      }

      stage = "checkpoint";
      cursor = Object.keys(page.LastEvaluatedKey ?? {}).length
        ? page.LastEvaluatedKey
        : undefined;
      const nextRevision = randomUUID();
      const values = {
        ":next": { S: nextRevision },
        ":cutoff": { S: cutoff },
        ...(revision && { ":previous": { S: revision } }),
        ...(cursor && { ":cursor": { M: cursor } }),
      };
      try {
        await send(
          new UpdateItemCommand({
            TableName: reportTable,
            Key: checkpointKey,
            ConditionExpression: revision
              ? "#revision = :previous"
              : "attribute_not_exists(#revision)",
            UpdateExpression: cursor
              ? "SET #revision = :next, #cutoff = :cutoff, #cursor = :cursor"
              : "SET #revision = :next, #cutoff = :cutoff REMOVE #cursor",
            ExpressionAttributeNames: {
              "#revision": "revision",
              "#cutoff": "cutoff",
              "#cursor": "cursor",
            },
            ExpressionAttributeValues: values,
          }),
        );
      } catch (error) {
        if (error.name !== "ConditionalCheckFailedException") throw error;
        state = "overlap";
        break;
      }
      totals.pages++;
      revision = nextRevision;
      if (!cursor) {
        state = "complete";
        break;
      }
    }
    // A completed sweep resets the cursor. Failed rows are eligible again on
    // the next sweep, while a bad row cannot block the pages after it.
    const result = { mode: "SCHEDULED", state, ...totals };
    console.info(result);
    if (totals.failed) {
      stage = "delivery";
      throw new Error("Retry failed rows on a subsequent sweep");
    }
    return result;
  } catch {
    throw new Error(`Scheduled notification failed at ${stage}`);
  } finally {
    await db?.end().catch(() => {});
    close();
  }
}

function parse(record, topic) {
  if (
    !topic ||
    record?.EventSource !== "aws:sns" ||
    record.Sns?.TopicArn !== topic
  )
    throw new Error("Unexpected source");
  const { type, patientId, reportId } = JSON.parse(record.Sns.Message) ?? {};
  if (
    type !== "REPORT_READY" ||
    typeof patientId !== "string" ||
    !uuid.test(patientId) ||
    typeof reportId !== "string" ||
    !uuid.test(reportId)
  )
    throw new Error("Invalid request");
  return { patientId, reportId };
}

export async function handler(event, context) {
  const e = process.env;
  if (event?.source === "aws.s3") return notifyFromCompletion(event, e);
  if (
    event?.source !== undefined ||
    event?.["detail-type"] !== undefined ||
    event?.resources !== undefined
  )
    return reconcile(event, context, e);
  if (event?.dryRun === true && !event.Records) {
    const sample = {
      type: "REPORT_READY",
      patientId: "11111111-1111-4111-8111-111111111111",
      reportId: "22222222-2222-8222-8222-222222222222",
    };
    parse(
      {
        EventSource: "aws:sns",
        Sns: { TopicArn: "mock", Message: JSON.stringify(sample) },
      },
      "mock",
    );
    return { mode: "DRY_RUN", sampleParsed: true, databaseWrites: 0 };
  }
  let stage = "validate";
  try {
    if (
      event?.Records?.length !== 1 ||
      !e.INBOX_TOPIC_ARN?.endsWith(":dms-report-inbox")
    )
      throw Error();
    const record = event.Records[0];
    if (
      record?.EventSource === "aws:sns" &&
      record.Sns?.TopicArn === e.INBOX_TOPIC_ARN &&
      record.Sns.Message === "INBOX_TEST" &&
      e.ENABLE_WRITES === "false"
    ) {
      const result = { mode: "SNS_TEST", databaseWrites: 0 };
      console.info(JSON.stringify(result));
      return result;
    }
    const { patientId, reportId } = parse(event.Records[0], e.INBOX_TOPIC_ARN);
    if (e.ENABLE_WRITES !== "true" || !databaseConfigured(e)) throw Error();
    stage = "verify report";
    const { DynamoDBClient, GetItemCommand } = await import(
      "@aws-sdk/client-dynamodb"
    );
    const { Item } = await new DynamoDBClient({}).send(
      new GetItemCommand({
        TableName: reportTable,
        ConsistentRead: true,
        Key: reportKey(patientId, reportId),
      }),
    );
    if (!isReady(Item, patientId, reportId)) throw Error();
    stage = "database";
    const db = await openDatabase(e);
    try {
      const status = await insert(db, patientId, reportId);
      console.info({ status });
      return { status };
    } finally {
      await db.end().catch(() => {});
    }
  } catch {
    throw new Error(`Inbox notification failed at ${stage}`);
  }
}
