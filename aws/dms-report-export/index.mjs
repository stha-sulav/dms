// The demo still runs its read-only synthetic query against PostgreSQL.

import { createHash } from "node:crypto";
import {
  DynamoDBClient,
  GetItemCommand,
  UpdateItemCommand,
} from "@aws-sdk/client-dynamodb";
import {
  HeadObjectCommand,
  PutObjectCommand,
  S3Client,
} from "@aws-sdk/client-s3";
import {
  reportCompletionKey,
  reportEventBucket,
} from "../report-completion-event.mjs";
import {
  isUuid,
  parseReportJob,
  str,
  verifiedJobDigest,
} from "../report-job.mjs";
import {
  isCognitoSubject,
  VERIFY_REPORT_OWNERSHIP,
} from "../report-ownership.mjs";
import { withReportPostgres } from "../report-postgres.mjs";

const db = new DynamoDBClient({}),
  s3 = new S3Client({});
const table = "dms-report-requests";
const owner = "demo-patient-04",
  start = "2026-12-13T00:00:00Z",
  end = "2026-12-20T00:00:00Z";
const demoSql = `
WITH samples(patient_id,measured_at,glucose_mg_dl,context) AS (VALUES
 ('demo-patient-04',timestamptz '2026-12-12 23:59:59+00',99,'RANDOM'),
 ('demo-patient-04',timestamptz '2026-12-13 00:00:00+00',91,'FASTING'),
 ('demo-patient-04',timestamptz '2026-12-16 12:30:00+00',128,'AFTER_MEAL'),
 ('demo-patient-05',timestamptz '2026-12-16 13:00:00+00',111,'RANDOM'),
 ('demo-patient-04',timestamptz '2026-12-19 23:59:59+00',105,'BEDTIME'),
 ('demo-patient-04',timestamptz '2026-12-20 00:00:00+00',90,'FASTING'))
SELECT measured_at,glucose_mg_dl,context FROM samples
WHERE patient_id=$1 AND measured_at >= $2::timestamptz AND measured_at < $3::timestamptz ORDER BY measured_at`;
const liveSql = `
 SELECT measured_at,glucose_mg_dl,context FROM glucose_readings
 WHERE patient_id=$1::uuid AND measured_at >= $2::timestamptz AND measured_at < $3::timestamptz
 ORDER BY measured_at ASC, id ASC`;
const ownershipSql = `
  SELECT EXISTS (
    SELECT 1
    FROM public.users AS u
    JOIN public.patient_profiles AS p ON p.user_id = u.id
    WHERE u.cognito_sub = $1::uuid AND p.id = $2::uuid
  ) AS authorized`;

async function verifyOwnership(event) {
  const { operation, subject, patientId } = event;
  if (
    Array.isArray(event) ||
    operation !== VERIFY_REPORT_OWNERSHIP ||
    !Object.hasOwn(event, "subject") ||
    !Object.hasOwn(event, "patientId") ||
    Object.keys(event).length !== 3 ||
    !isCognitoSubject(subject) ||
    !isUuid(patientId)
  )
    throw Error("Invalid report ownership event");

  try {
    return await withReportPostgres(async (client) => {
      const { rows } = await client.query(ownershipSql, [subject, patientId]);
      if (rows.length !== 1 || typeof rows[0]?.authorized !== "boolean")
        throw Error("Invalid database ownership result");
      return rows[0].authorized;
    });
  } catch {
    throw Error("Report ownership lookup failed");
  }
}

function csvField(value) {
  const text = String(value);
  return /[",\r\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
}

function csv(rows) {
  return [
    "measured_at_utc,glucose_mg_dl,context",
    ...rows.map((r) =>
      [new Date(r.measured_at).toISOString(), r.glucose_mg_dl, r.context]
        .map(csvField)
        .join(","),
    ),
    "",
  ].join("\r\n");
}
async function query(client, sql, patientId, a, b) {
  if (
    typeof a !== "string" ||
    typeof b !== "string" ||
    !/Z$/.test(a) ||
    !/Z$/.test(b) ||
    Date.parse(b) - Date.parse(a) !== 604800000
  )
    throw Error("Expected seven UTC days");
  return (await client.query(sql, [patientId, a, b])).rows;
}
async function dry(client) {
  const rows = await query(client, demoSql, owner, start, end);
  const empty = await query(
    client,
    demoSql,
    owner,
    "2026-11-01T00:00:00Z",
    "2026-11-08T00:00:00Z",
  );
  if (
    rows.map((x) => x.glucose_mg_dl).join() !== "91,128,105" ||
    empty.length ||
    csv(empty).trim().split("\n").length !== 1
  )
    throw Error("Fixture test failed");
  return {
    mode: "DEMO_CHECK",
    rows: rows.length,
    emptyRows: empty.length,
    headerOnly: true,
    writes: 0,
  };
}
async function processRecord(record, ctx) {
  const account = ctx.invokedFunctionArn.split(":")[4];
  if (
    record.eventSource !== "aws:sqs" ||
    record.eventSourceARN !==
      `arn:aws:sqs:us-east-1:${account}:dms-report-queue`
  )
    throw Error("Unexpected queue");
  const job = parseReportJob(record.body);
  if (
    !job ||
    job.patientId.length !== 36 ||
    job.reportId.length !== 36 ||
    !isUuid(job.patientId) ||
    !isUuid(job.reportId)
  )
    return;
  const { patientId, reportId } = job;
  const obj = {
    Bucket: reportEventBucket,
    Key: `task2/reports/${patientId}/${reportId}.csv`,
  };
  const ref = {
    TableName: table,
    Key: { patientId: { S: patientId }, reportId: { S: reportId } },
  };
  const { Item: i } = await db.send(
    new GetItemCommand({ ...ref, ConsistentRead: true }),
  );
  const digest = verifiedJobDigest(job, i);
  if (!digest || !isLive(i)) return;
  if (i.status?.S === "Ready" && i.fileKey?.S === obj.Key) {
    await writeCompletionMarker(patientId, reportId);
    return;
  }
  if (i.status?.S !== "Processing") return;
  if (!(await confirmDispatch(ref, i, digest))) return;
  const a = i.rangeStart?.S,
    b = i.rangeEnd?.S;
  const rows = await withReportPostgres((client) =>
    query(client, liveSql, patientId, a, b),
  );
  const Body = csv(rows),
    hash = createHash("sha256").update(Body).digest("hex");
  try {
    await s3.send(
      new PutObjectCommand({
        ...obj,
        Body,
        ContentType: "text/csv; charset=utf-8",
        IfNoneMatch: "*",
        Metadata: { sha256: hash },
      }),
    );
  } catch (err) {
    if (err.$metadata?.httpStatusCode !== 412) throw err;
    if ((await s3.send(new HeadObjectCommand(obj))).Metadata?.sha256 !== hash)
      throw Error("Existing CSV differs");
  }
  try {
    await db.send(
      new UpdateItemCommand({
        ...ref,
        ConditionExpression:
          "#s=:p AND rangeStart=:a AND rangeEnd=:b AND (#d=:mode OR attribute_not_exists(#d)) AND authorizationDigest=:digest AND dispatch=:sent",
        UpdateExpression: "SET #s=:r, fileKey=:k, rowCount=:n, updatedAt=:t",
        ExpressionAttributeNames: { "#s": "status", "#d": "demo" },
        ExpressionAttributeValues: {
          ":p": { S: "Processing" },
          ":r": { S: "Ready" },
          ":mode": { BOOL: false },
          ":digest": str(digest),
          ":sent": str("Sent"),
          ":a": { S: a },
          ":b": { S: b },
          ":k": { S: obj.Key },
          ":n": { N: String(rows.length) },
          ":t": { S: new Date().toISOString() },
        },
      }),
    );
  } catch (err) {
    if (err.name !== "ConditionalCheckFailedException") throw err;
    const current = (
      await db.send(new GetItemCommand({ ...ref, ConsistentRead: true }))
    ).Item;
    if (!current || !isLive(current)) throw err;
    if (!verifiedJobDigest(job, current)) return;
    if (current.status?.S === "Failed") return;
    if (current.status?.S !== "Ready" || current.fileKey?.S !== obj.Key)
      throw err;
  }
  await writeCompletionMarker(patientId, reportId);
  console.info({
    messageId: record.messageId,
    result: "Ready",
    rows: rows.length,
  });
}

async function writeCompletionMarker(patientId, reportId) {
  if (process.env.ENABLE_REPORT_COMPLETION_MARKERS !== "true") return;
  try {
    await s3.send(
      new PutObjectCommand({
        Bucket: reportEventBucket,
        Key: reportCompletionKey(patientId, reportId),
        Body: '{"version":1}',
        ContentType: "application/json",
        IfNoneMatch: "*",
      }),
      { abortSignal: AbortSignal.timeout(3000) },
    );
  } catch (error) {
    // An earlier attempt may have stored the marker before losing its response.
    if (error?.$metadata?.httpStatusCode !== 412)
      console.warn({ code: "REPORT_COMPLETION_MARKER_FAILED" });
  }
}

function isLive(item) {
  return item.demo === undefined || item.demo.BOOL === false;
}

async function confirmDispatch(ref, item, digest) {
  if (item.dispatch?.S === "Sent") return true;
  if (!["Pending", "Unknown"].includes(item.dispatch?.S)) return false;
  try {
    await db.send(
      new UpdateItemCommand({
        ...ref,
        ConditionExpression:
          "#s=:processing AND authorizationDigest=:digest AND dispatch IN (:pending, :unknown)",
        UpdateExpression: "SET dispatch=:sent, updatedAt=:now",
        ExpressionAttributeNames: { "#s": "status" },
        ExpressionAttributeValues: {
          ":processing": str("Processing"),
          ":digest": str(digest),
          ":pending": str("Pending"),
          ":unknown": str("Unknown"),
          ":sent": str("Sent"),
          ":now": str(new Date().toISOString()),
        },
      }),
    );
    return true;
  } catch (error) {
    if (error.name !== "ConditionalCheckFailedException") throw error;
    const { Item } = await db.send(
      new GetItemCommand({ ...ref, ConsistentRead: true }),
    );
    return (
      Item?.status?.S === "Processing" &&
      Item.authorizationDigest?.S === digest &&
      Item.dispatch?.S === "Sent" &&
      isLive(Item)
    );
  }
}

export async function handler(event, ctx) {
  if (event && Object.hasOwn(event, "operation")) return verifyOwnership(event);
  if (event?.dryRun === true && !event.Records) {
    return withReportPostgres(dry).catch(() => {
      throw Error("Demo export failed");
    });
  }
  if (!event?.Records?.length) throw Error("Expected SQS records or dryRun");
  for (const r of event.Records) {
    try {
      await processRecord(r, ctx);
    } catch {
      console.error({ messageId: r.messageId, code: "REPORT_EXPORT_FAILED" });
      throw Error("Report export failed");
    }
  }
}
