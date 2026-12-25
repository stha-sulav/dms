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
import pg from "pg";
import { reportPatientAccess } from "../report-patient-scope.mjs";

const db = new DynamoDBClient({}),
  s3 = new S3Client({});
const table = "dms-report-requests",
  bucket = "dms-app-storage";
const owner = "demo-patient-04",
  start = "2026-12-13T00:00:00Z",
  end = "2026-12-20T00:00:00Z";
const uuid =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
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
async function connect(run) {
  const e = process.env;
  for (const k of ["DB_HOST", "DB_PORT", "DB_NAME", "DB_USER", "DB_PASSWORD"])
    if (!e[k]) throw Error(`Missing ${k}`);
  const client = new pg.Client({
    host: e.DB_HOST,
    port: Number(e.DB_PORT),
    database: e.DB_NAME,
    user: e.DB_USER,
    password: e.DB_PASSWORD,
    ssl: { rejectUnauthorized: true },
    connectionTimeoutMillis: 6000,
    statement_timeout: 5000,
  });
  try {
    await client.connect();
    return await run(client);
  } finally {
    await client.end().catch(() => {});
  }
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
  const { patientId, reportId } = JSON.parse(record.body) ?? {};
  if (typeof patientId !== "string" || typeof reportId !== "string")
    throw Error("Invalid report IDs");
  const demo = patientId === owner && /^demo-report-[0-9]{2,8}$/.test(reportId);
  if (!demo && !(uuid.test(patientId) && uuid.test(reportId)))
    throw Error("Invalid report IDs");
  if (reportPatientAccess(patientId) !== "allowed")
    throw Error("Report patient scope denied");
  const ref = {
    TableName: table,
    Key: { patientId: { S: patientId }, reportId: { S: reportId } },
  };
  const { Item: i } = await db.send(
    new GetItemCommand({ ...ref, ConsistentRead: true }),
  );
  if (!i || !matchesMode(i, demo)) throw Error("Unexpected report mode");
  if (i.status?.S === "Ready" || i.status?.S === "Failed") return;
  if (i.status?.S !== "Processing") throw Error("Expected Processing request");
  const a = i.rangeStart?.S,
    b = i.rangeEnd?.S;
  const rows = await connect((c) =>
    query(c, demo ? demoSql : liveSql, patientId, a, b),
  );
  const Body = csv(rows),
    hash = createHash("sha256").update(Body).digest("hex");
  const obj = {
    Bucket: bucket,
    Key: `task2/reports/${patientId}/${reportId}.csv`,
  };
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
        ConditionExpression: `#s=:p AND rangeStart=:a AND rangeEnd=:b AND ${
          demo ? "#d=:mode" : "(#d=:mode OR attribute_not_exists(#d))"
        }`,
        UpdateExpression: "SET #s=:r, fileKey=:k, rowCount=:n, updatedAt=:t",
        ExpressionAttributeNames: { "#s": "status", "#d": "demo" },
        ExpressionAttributeValues: {
          ":p": { S: "Processing" },
          ":r": { S: "Ready" },
          ":mode": { BOOL: demo },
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
    if (!current || !matchesMode(current, demo)) throw err;
    if (current.status?.S === "Failed") return;
    if (current.status?.S !== "Ready" || current.fileKey?.S !== obj.Key)
      throw err;
  }
  console.info({
    messageId: record.messageId,
    result: "Ready",
    rows: rows.length,
  });
}

function matchesMode(item, demo) {
  return item.demo?.BOOL === demo || (!demo && item.demo === undefined);
}

export async function handler(event, ctx) {
  if (event?.dryRun === true && !event.Records) {
    return connect(dry).catch(() => {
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
