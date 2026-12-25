import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { beforeEach, test } from "node:test";
import {
  GetItemCommand,
  HeadObjectCommand,
  PutItemCommand,
  PutObjectCommand,
  SendMessageCommand,
  services,
  UpdateItemCommand,
} from "./fixtures/report-lambda-mocks.mjs";

const { handler: exportReport } = await import("./dms-report-export/index.mjs");
const { handler: failReport } = await import("./dms-report-failure/index.mjs");
const { handler: submitReport } = await import(
  "./dms-report-request/index.mjs"
);

const patientId = randomUUID();
const otherPatientId = randomUUID();
const reportId = randomUUID();
const rangeStart = "2026-12-13T00:00:00.000Z";
const rangeEnd = "2026-12-20T00:00:00.000Z";
const header = "measured_at_utc,glucose_mg_dl,context\r\n";
const bucket = "dms-app-storage";
const table = "dms-report-requests";
const account = "000000000000";
const queueUrl = `https://sqs.us-east-1.amazonaws.com/${account}/dms-report-queue`;
const roleArn = `arn:aws:iam::${account}:role/synthetic-web`;
const callerArn = `arn:aws:sts::${account}:assumed-role/synthetic-web/synthetic-session`;
const context = {
  invokedFunctionArn: `arn:aws:lambda:us-east-1:${account}:function:synthetic-test`,
};
const report = { patientId, reportId };
const demoPatientId = "demo-patient-04";
const demoReport = { patientId: demoPatientId, reportId: "demo-report-04" };
const demoFailure = { patientId: demoPatientId, reportId: "demo-report-06" };
const items = new Map();
const objects = new Map();
let readings;
let queries;
let updates;
let uploads;
let ended;

function key({ patientId, reportId }) {
  return `${patientId}/${reportId}`;
}

function fileKey(ids) {
  return `task2/reports/${key(ids)}.csv`;
}

function putRequest(ids = report, fields = {}) {
  items.set(key(ids), {
    patientId: { S: ids.patientId },
    reportId: { S: ids.reportId },
    rangeStart: { S: rangeStart },
    rangeEnd: { S: rangeEnd },
    status: { S: "Processing" },
    ...fields,
  });
}

function request(ids = report) {
  return items.get(key(ids));
}

function queueEvent(ids, queue = "dms-report-queue") {
  return {
    Records: [
      {
        messageId: "synthetic-message",
        eventSource: "aws:sqs",
        eventSourceARN: `arn:aws:sqs:us-east-1:${account}:${queue}`,
        body: JSON.stringify(ids),
      },
    ],
  };
}

function fixtureEvent(fixture, queue) {
  const input = JSON.parse(
    readFileSync(new URL(fixture, import.meta.url), "utf8"),
  );
  return queueEvent(JSON.parse(input.Records[0].body), queue);
}

function runExport(ids = report) {
  return exportReport(queueEvent(ids), context);
}

function runFailure(ids = report) {
  return failReport(queueEvent(ids, "dms-report-dlq"), context);
}

function requestReport(ids = report, caller = callerArn) {
  return submitReport({
    routeKey: "POST /reports",
    requestContext: { authorizer: { iam: { userArn: caller } } },
    body: JSON.stringify(ids),
  });
}

function forbidServiceCalls(t) {
  for (const service of ["dynamo", "sqs", "connect", "query", "s3"]) {
    const operation = t.mock.method(services, service, () => {
      assert.fail(`Unexpected ${service} operation`);
    });
    t.after(() => assert.equal(operation.mock.callCount(), 0, service));
  }
}

function conditionalFailure() {
  return Object.assign(new Error("Synthetic conditional failure"), {
    name: "ConditionalCheckFailedException",
  });
}

beforeEach((t) => {
  items.clear();
  objects.clear();
  readings = [];
  queries = [];
  updates = [];
  uploads = [];
  ended = 0;
  const dbConfig = {
    DB_HOST: "synthetic.example.test",
    DB_PORT: "5432",
    DB_NAME: "synthetic_db",
    DB_USER: "synthetic_user",
    DB_PASSWORD: "synthetic_password",
  };
  const testConfig = {
    ...dbConfig,
    REPORT_PATIENT_SCOPE: "all",
    REPORT_SYNTHETIC_PATIENT_IDS: patientId,
    LIVE: "true",
    TABLE_NAME: table,
    QUEUE_URL: queueUrl,
    APP_ROLE_ARN: roleArn,
  };
  for (const [name, value] of Object.entries(testConfig)) {
    const previous = process.env[name];
    process.env[name] = value;
    t.after(() => {
      if (previous === undefined) delete process.env[name];
      else process.env[name] = previous;
    });
  }
  t.mock.method(console, "info", () => {});
  t.mock.method(console, "error", () => {});

  services.connect = (options) => {
    assert.deepEqual(options, {
      host: dbConfig.DB_HOST,
      port: 5432,
      database: dbConfig.DB_NAME,
      user: dbConfig.DB_USER,
      password: dbConfig.DB_PASSWORD,
      ssl: { rejectUnauthorized: true },
      connectionTimeoutMillis: 6000,
      statement_timeout: 5000,
    });
  };
  services.end = () => {
    ended++;
  };
  services.query = (sql, params) => {
    queries.push(params);
    const [owner, start, end] = params;
    const demo = sql.includes("FROM samples");
    assert.match(
      sql,
      /measured_at >= \$2::timestamptz AND measured_at < \$3::timestamptz/,
    );
    let data = readings;
    if (demo) {
      assert.match(sql, /WHERE patient_id=\$1 AND/);
      data = Array.from(
        sql.matchAll(/\('([^']+)',timestamptz '([^']+)',(\d+),'([^']+)'\)/g),
        ([, patient, time, value, context]) => ({
          patient_id: patient,
          measured_at: new Date(time).toISOString(),
          glucose_mg_dl: value,
          context,
        }),
      );
    } else {
      assert.match(
        sql,
        /FROM glucose_readings\s+WHERE patient_id=\$1::uuid AND/,
      );
      assert.match(sql, /ORDER BY measured_at ASC, id ASC/);
      assert.ok(!sql.includes(owner));
    }
    return {
      rows: data
        .filter(
          (row) =>
            row.patient_id === owner &&
            Date.parse(row.measured_at) >= Date.parse(start) &&
            Date.parse(row.measured_at) < Date.parse(end),
        )
        .sort(
          (a, b) =>
            Date.parse(a.measured_at) - Date.parse(b.measured_at) ||
            (demo ? 0 : a.id.localeCompare(b.id)),
        ),
    };
  };

  services.dynamo = (command) => {
    const input = command.input;
    assert.equal(input.TableName, table);
    const item = request({
      patientId: input.Key.patientId.S,
      reportId: input.Key.reportId.S,
    });
    if (command instanceof GetItemCommand) {
      assert.equal(input.ConsistentRead, true);
      return { Item: structuredClone(item) };
    }
    assert.ok(command instanceof UpdateItemCommand);
    updates.push(input);
    const values = input.ExpressionAttributeValues;
    const ready = Boolean(values[":r"]);
    const demo = values[":mode"].BOOL;
    const modeCondition = demo
      ? /#d\s*=\s*:mode$/
      : /\(#d\s*=\s*:mode OR attribute_not_exists\(#d\)\)$/;
    assert.match(input.ConditionExpression, modeCondition);
    assert.match(input.ConditionExpression, /#s\s*=\s*:(p|processing)\b/);
    if (ready)
      assert.match(input.ConditionExpression, /rangeStart=:a AND rangeEnd=:b/);
    if (
      item?.status.S !== "Processing" ||
      (item.demo?.BOOL !== demo && (demo || item.demo !== undefined)) ||
      (ready &&
        (item.rangeStart.S !== values[":a"].S ||
          item.rangeEnd.S !== values[":b"].S))
    )
      throw conditionalFailure();
    item.status = values[ready ? ":r" : ":failed"];
    item.updatedAt = values[ready ? ":t" : ":now"];
    if (ready) {
      assert.equal(
        input.UpdateExpression,
        "SET #s=:r, fileKey=:k, rowCount=:n, updatedAt=:t",
      );
      item.fileKey = values[":k"];
      item.rowCount = values[":n"];
    } else {
      assert.match(
        input.UpdateExpression,
        /failureReason = :reason.*failedAt = :now/,
      );
      item.failedAt = values[":now"];
      item.failureReason = values[":reason"];
    }
    return {};
  };

  services.sqs = () => assert.fail("Unexpected SQS send");

  services.s3 = (command) => {
    const input = command.input;
    assert.equal(input.Bucket, bucket);
    if (command instanceof HeadObjectCommand)
      return { Metadata: objects.get(input.Key)?.Metadata };
    assert.ok(command instanceof PutObjectCommand);
    uploads.push(input);
    assert.equal(input.IfNoneMatch, "*");
    assert.equal(input.ACL, undefined);
    assert.equal(input.ContentType, "text/csv; charset=utf-8");
    assert.match(input.Metadata.sha256, /^[0-9a-f]{64}$/);
    if (objects.has(input.Key))
      throw Object.assign(new Error("Synthetic object already exists"), {
        $metadata: { httpStatusCode: 412 },
      });
    objects.set(input.Key, input);
    return {};
  };
});

for (const scope of ["synthetic", "all"]) {
  test(`${scope} scope queues one report and preserves the stored window on replay`, async (t) => {
    process.env.REPORT_PATIENT_SCOPE = scope;
    if (scope === "synthetic")
      process.env.REPORT_SYNTHETIC_PATIENT_IDS = `${randomUUID()},${patientId}`;
    else delete process.env.REPORT_SYNTHETIC_PATIENT_IDS;
    t.mock.timers.enable({ apis: ["Date"], now: Date.parse(rangeEnd) });
    const messages = [];
    const workerDynamo = services.dynamo;
    services.dynamo = async (command) => {
      const { Item, ConditionExpression, ExpressionAttributeValues } =
        command.input;
      if (command instanceof PutItemCommand) {
        assert.equal(ConditionExpression, "attribute_not_exists(reportId)");
        if (request()) throw conditionalFailure();
        putRequest(report, Item);
        return {};
      }
      if (ExpressionAttributeValues?.[":d"]) {
        assert.equal(
          ConditionExpression,
          "#s=:processing AND dispatch=:pending",
        );
        assert.equal(request().dispatch.S, "Pending");
        request().dispatch = ExpressionAttributeValues[":d"];
        return {};
      }
      return workerDynamo(command);
    };
    services.sqs = (command) => {
      assert.ok(command instanceof SendMessageCommand);
      assert.equal(command.input.QueueUrl, queueUrl);
      messages.push(JSON.parse(command.input.MessageBody));
      return {};
    };

    const accepted = await requestReport();
    assert.equal(accepted.statusCode, 202);
    assert.deepEqual(JSON.parse(accepted.body), {
      reportId,
      status: "Processing",
    });
    assert.equal(request().dispatch.S, "Sent");
    t.mock.timers.tick(86_400_000);
    assert.deepEqual(await requestReport(), accepted);
    assert.deepEqual(messages, [report]);
    assert.equal(request().rangeStart.S, rangeStart);
    assert.equal(request().rangeEnd.S, rangeEnd);

    await runExport(messages[0]);
    assert.equal(request().status.S, "Ready");
    assert.equal(objects.get(fileKey(report)).Body, header);
    assert.equal((await requestReport()).statusCode, 200);
    assert.deepEqual(messages, [report]);
  });
}

test("the pilot denies foreign patient requests and worker messages before I/O", async (t) => {
  process.env.REPORT_PATIENT_SCOPE = "synthetic";
  const foreignReport = { patientId: otherPatientId, reportId };
  putRequest(foreignReport);
  forbidServiceCalls(t);

  assert.equal((await requestReport(foreignReport)).statusCode, 403);
  await assert.rejects(runExport(foreignReport), /Report export failed/);
  await assert.rejects(
    runFailure(foreignReport),
    /Report patient scope denied/,
  );
  assert.equal(request(foreignReport).status.S, "Processing");
});

test("all live paths fail closed for invalid scope or allowlist configuration", async (t) => {
  forbidServiceCalls(t);
  for (const [scope, ids] of [
    [undefined, patientId],
    ["", patientId],
    ["Synthetic", patientId],
    ["synthetic ", patientId],
    ["synthetic", undefined],
    ["synthetic", ""],
    ["synthetic", `A${patientId.slice(1)}`],
    ["synthetic", `${patientId},`],
    ["synthetic", `${patientId}\n`],
    ["synthetic", `${patientId},invalid`],
  ]) {
    if (scope === undefined) delete process.env.REPORT_PATIENT_SCOPE;
    else process.env.REPORT_PATIENT_SCOPE = scope;
    if (ids === undefined) delete process.env.REPORT_SYNTHETIC_PATIENT_IDS;
    else process.env.REPORT_SYNTHETIC_PATIENT_IDS = ids;
    assert.equal((await requestReport()).statusCode, 503);
    await assert.rejects(runExport(), /Report export failed/);
    await assert.rejects(runFailure(), /Report patient scope denied/);
  }
});

test("an allowlisted patient still requires the approved live caller", async (t) => {
  process.env.REPORT_PATIENT_SCOPE = "synthetic";
  forbidServiceCalls(t);
  assert.equal((await requestReport(report, null)).statusCode, 403);
  assert.equal(
    (await requestReport(report, callerArn.replace("synthetic-web/", "other/")))
      .statusCode,
    403,
  );
  delete process.env.APP_ROLE_ARN;
  assert.equal((await requestReport()).statusCode, 403);
});

test("dry-run intake is side-effect free without live configuration", async (t) => {
  process.env.LIVE = "false";
  delete process.env.REPORT_PATIENT_SCOPE;
  delete process.env.REPORT_SYNTHETIC_PATIENT_IDS;
  delete process.env.APP_ROLE_ARN;
  delete process.env.TABLE_NAME;
  delete process.env.QUEUE_URL;
  forbidServiceCalls(t);
  const result = await requestReport(report, null);
  const body = JSON.parse(result.body);
  assert.equal(result.statusCode, 200);
  assert.equal(body.mode, "DRY_RUN");
  assert.equal(body.writes, 0);
  assert.equal(body.messages, 0);
  assert.equal(
    Date.parse(body.rangeEnd) - Date.parse(body.rangeStart),
    604_800_000,
  );
});

test("disabling intake leaves existing allowlisted jobs eligible for both workers", async () => {
  process.env.REPORT_PATIENT_SCOPE = "synthetic";
  process.env.LIVE = "false";
  const exhaustedReport = { patientId, reportId: randomUUID() };
  putRequest();
  putRequest(exhaustedReport);
  assert.equal(JSON.parse((await requestReport()).body).mode, "DRY_RUN");
  await runExport();
  assert.equal(request().status.S, "Ready");
  assert.deepEqual(await runFailure(exhaustedReport), { result: "Failed" });
  assert.deepEqual(await runFailure(), { result: "Unchanged Ready" });
});

test("wrong queues and malformed worker messages are rejected without I/O", async (t) => {
  process.env.REPORT_PATIENT_SCOPE = "synthetic";
  forbidServiceCalls(t);
  await assert.rejects(
    exportReport(queueEvent(report, "other-queue"), context),
    /Report export failed/,
  );
  await assert.rejects(
    failReport(queueEvent(report, "other-queue"), context),
    /Expected one report DLQ record/,
  );
  await assert.rejects(runExport({ patientId }), /Report export failed/);
  await assert.rejects(runFailure({ patientId }), /Invalid report IDs/);
});

test("preserves the demo CSV, direct check and failure fixture", async () => {
  putRequest(demoReport, { demo: { BOOL: true } });
  putRequest(demoFailure, { demo: { BOOL: true } });
  assert.deepEqual(await exportReport({ dryRun: true }, context), {
    mode: "DEMO_CHECK",
    rows: 3,
    emptyRows: 0,
    headerOnly: true,
    writes: 0,
  });
  assert.deepEqual(await failReport({ dryRun: true }, context), {
    mode: "DRY_RUN",
    status: "Processing",
    demo: true,
    eligible: true,
    writes: 0,
  });
  assert.equal(objects.size, 0);
  assert.equal(updates.length, 0);
  await exportReport(
    fixtureEvent("./fixtures/report-export-demo.json"),
    context,
  );
  assert.deepEqual(
    await failReport(
      fixtureEvent("./fixtures/report-failure-demo.json", "dms-report-dlq"),
      context,
    ),
    { result: "Failed" },
  );
  assert.equal(request(demoReport).status.S, "Ready");
  assert.equal(request(demoFailure).status.S, "Failed");
  assert.equal(
    objects.get(fileKey(demoReport)).Body,
    header +
      "2026-12-13T00:00:00.000Z,91,FASTING\r\n" +
      "2026-12-16T12:30:00.000Z,128,AFTER_MEAL\r\n" +
      "2026-12-19T23:59:59.000Z,105,BEDTIME\r\n",
  );
});

function glucose(id, measured_at, glucose_mg_dl, options = {}) {
  return {
    id,
    measured_at,
    glucose_mg_dl,
    context: "FASTING",
    patient_id: patientId,
    ...options,
  };
}

test("exports the original live window with patient isolation, ordered ties and CSV escaping", async () => {
  putRequest();
  putRequest(
    { ...report, patientId: otherPatientId },
    { demo: { BOOL: false } },
  );
  readings.push(
    glucose("4", rangeEnd, "111"),
    glucose("3", "2026-12-19T12:00:00.000Z", "103.50", {
      context: 'Synthetic, "quoted"\nline',
    }),
    glucose("2", rangeStart, "102.00"),
    glucose("0", "2026-12-12T23:59:59.999Z", "100"),
    glucose("1", rangeStart, "101.00"),
    glucose("5", rangeStart, "135.00", { patient_id: otherPatientId }),
  );
  await runExport();
  assert.deepEqual(queries, [[patientId, rangeStart, rangeEnd]]);
  assert.equal(
    objects.get(fileKey(report)).Body,
    header +
      "2026-12-13T00:00:00.000Z,101.00,FASTING\r\n" +
      "2026-12-13T00:00:00.000Z,102.00,FASTING\r\n" +
      '2026-12-19T12:00:00.000Z,103.50,"Synthetic, ""quoted""\nline"\r\n',
  );
  assert.equal(request().status.S, "Ready");
  assert.equal(request().fileKey.S, fileKey(report));
  assert.equal(request().rowCount.N, "3");
  const other = { ...report, patientId: otherPatientId };
  assert.equal(request(other).status.S, "Processing");
  await runExport(other);
  assert.equal(
    objects.get(fileKey(other)).Body,
    `${header}2026-12-13T00:00:00.000Z,135.00,FASTING\r\n`,
  );
});

test("exports headers only for an empty live window", async () => {
  putRequest();
  await runExport();
  assert.equal(objects.get(fileKey(report)).Body, header);
  assert.equal(request().rowCount.N, "0");
});

test("rejects mixed or mismatched report modes and unregistered patient/report pairs", async () => {
  putRequest(report, { demo: { BOOL: true } });
  await assert.rejects(runExport(), /Report export failed/);
  await assert.rejects(runFailure(), /Unexpected request state/);
  putRequest(demoReport, { demo: { BOOL: false } });
  await assert.rejects(runExport(demoReport), /Report export failed/);
  await assert.rejects(
    runExport({ ...report, reportId: demoReport.reportId }),
    /Report export failed/,
  );
  await assert.rejects(
    runExport({ ...report, patientId: otherPatientId }),
    /Report export failed/,
  );
  assert.equal(queries.length, 0);
  assert.equal(uploads.length, 0);
});

test("requires a stored seven-day UTC window and the original queue", async () => {
  putRequest(report, { rangeEnd: { S: "2026-12-21T00:00:00.000Z" } });
  await assert.rejects(runExport(), /Report export failed/);
  await assert.rejects(
    exportReport(queueEvent(report, "wrong-queue"), context),
    /Report export failed/,
  );
  await assert.rejects(
    failReport(queueEvent(report), context),
    /Expected one report DLQ record/,
  );
  assert.equal(queries.length, 0);
  assert.equal(uploads.length, 0);
  assert.equal(updates.length, 0);
});

test("concurrent and later deliveries leave one object and one Ready transition", async () => {
  putRequest();
  await Promise.all([runExport(), runExport()]);
  assert.equal(uploads.length, 2);
  assert.equal(updates.length, 2);
  assert.equal(objects.size, 1);
  assert.equal(request().status.S, "Ready");
  await runExport();
  assert.equal(queries.length, 2);
  assert.equal(uploads.length, 2);
  assert.equal(updates.length, 2);
});

test("a retry after S3 storage reuses matching bytes and the saved period", async () => {
  putRequest();
  const send = services.dynamo;
  services.dynamo = (command) => {
    if (command instanceof UpdateItemCommand)
      throw new Error("Synthetic temporary DynamoDB failure");
    return send(command);
  };
  await assert.rejects(runExport(), /Report export failed/);
  const firstObject = objects.get(fileKey(report));
  assert.ok(firstObject);
  assert.equal(request().status.S, "Processing");
  services.dynamo = send;
  await runExport();
  assert.equal(objects.get(fileKey(report)), firstObject);
  assert.deepEqual(queries, [
    [patientId, rangeStart, rangeEnd],
    [patientId, rangeStart, rangeEnd],
  ]);
  assert.equal(request().status.S, "Ready");
});

test("a pre-existing object with different bytes stays untouched and the request can retry", async () => {
  putRequest();
  const existing = { Metadata: { sha256: "0".repeat(64) } };
  objects.set(fileKey(report), existing);
  await assert.rejects(runExport(), /Report export failed/);
  assert.equal(objects.get(fileKey(report)), existing);
  assert.equal(request().status.S, "Processing");
  assert.equal(updates.length, 0);
});

test("PostgreSQL and S3 failures are retryable and leave Processing", async () => {
  putRequest();
  const query = services.query;
  const storage = services.s3;
  services.query = () => {
    throw new Error("Synthetic sensitive PostgreSQL detail");
  };
  await assert.rejects(runExport(), { message: "Report export failed" });
  assert.equal(ended, 1);
  assert.equal(uploads.length, 0);
  services.query = query;
  services.s3 = () => {
    throw new Error("Synthetic sensitive S3 detail");
  };
  await assert.rejects(runExport(), { message: "Report export failed" });
  assert.equal(request().status.S, "Processing");
  assert.equal(updates.length, 0);
  assert.equal(objects.size, 0);
  services.s3 = storage;
  await runExport();
  assert.equal(request().status.S, "Ready");
});

test("the DLQ marks a live request Failed and protects Ready and Failed from replay", async () => {
  putRequest(report, { demo: { BOOL: false } });
  assert.deepEqual(await runFailure(), { result: "Failed" });
  assert.equal(request().failureReason.S, "EXPORT_RETRIES_EXHAUSTED");
  assert.equal(request().failedAt.S, request().updatedAt.S);
  const failed = structuredClone(request());
  assert.deepEqual(await runFailure(), { result: "Unchanged Failed" });
  await runExport();
  assert.deepEqual(request(), failed);
  assert.equal(uploads.length, 0);

  const ready = { ...report, reportId: "660e8400-e29b-81d4-a716-446655440003" };
  putRequest(ready, { status: { S: "Ready" }, fileKey: { S: fileKey(ready) } });
  const original = structuredClone(request(ready));
  assert.deepEqual(await runFailure(ready), { result: "Unchanged Ready" });
  assert.deepEqual(request(ready), original);
});

test("an in-flight export cannot transition a concurrently Failed request to Ready", async () => {
  putRequest();
  const storage = services.s3;
  services.s3 = async (command) => {
    const result = await storage(command);
    await runFailure();
    return result;
  };
  await runExport();
  assert.equal(request().status.S, "Failed");
  assert.equal(request().fileKey, undefined);
});

test("a window changed during export cannot be marked Ready", async () => {
  putRequest();
  const storage = services.s3;
  services.s3 = async (command) => {
    const result = await storage(command);
    request().rangeStart.S = "2026-12-14T00:00:00.000Z";
    request().rangeEnd.S = "2026-12-21T00:00:00.000Z";
    return result;
  };
  await assert.rejects(runExport(), /Report export failed/);
  assert.deepEqual(queries, [[patientId, rangeStart, rangeEnd]]);
  assert.equal(request().status.S, "Processing");
  assert.equal(request().fileKey, undefined);
});

test("a transient DLQ update error fails the invocation and permits a later retry", async () => {
  putRequest();
  const send = services.dynamo;
  services.dynamo = () => {
    throw new Error("Synthetic sensitive retry detail");
  };
  await assert.rejects(runFailure(), {
    message: "Report failure update failed",
  });
  assert.equal(request().status.S, "Processing");
  services.dynamo = send;
  assert.deepEqual(await runFailure(), { result: "Failed" });
});
