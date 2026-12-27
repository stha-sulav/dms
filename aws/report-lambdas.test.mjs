import assert from "node:assert/strict";
import { generateKeyPairSync, randomUUID, sign } from "node:crypto";
import { readFileSync } from "node:fs";
import { beforeEach, test } from "node:test";
import { FetchError } from "aws-jwt-verify/error";
import { SimpleFetcher } from "aws-jwt-verify/https";
import {
  GetItemCommand,
  HeadObjectCommand,
  InvokeCommand,
  PutItemCommand,
  PutObjectCommand,
  SendMessageCommand,
  services,
  UpdateItemCommand,
} from "./fixtures/report-lambda-mocks.mjs";
import {
  authorizationDigest,
  isUuid,
  newJobAuthorization,
} from "./report-job.mjs";
import { VERIFY_REPORT_OWNERSHIP } from "./report-ownership.mjs";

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
const ownershipArn = `arn:aws:lambda:us-east-1:${account}:function:dms-report-export`;
const callerArn = `arn:aws:sts::${account}:assumed-role/synthetic-web/synthetic-session`;
const context = {
  invokedFunctionArn: `arn:aws:lambda:us-east-1:${account}:function:synthetic-test`,
};
const report = { patientId, reportId };
const existingSubject = randomUUID();
const recentSubject = randomUUID();
const nonRfcSubject = "01234567-89ab-fdef-0123-456789abcdef";
const otherReport = { patientId: otherPatientId, reportId: randomUUID() };
const pool = "us-east-1_Synthetic";
const issuer = `https://cognito-idp.us-east-1.amazonaws.com/${pool}`;
const clientId = "syntheticreportclient";
const keys = generateKeyPairSync("rsa", { modulusLength: 2048 });
const jwk = { ...keys.publicKey.export({ format: "jwk" }), kid: "fixture" };
const authorization = newJobAuthorization();
const owners = new Map();
const messages = [];
const ownershipEvent = (subject = existingSubject, id = patientId) => ({
  operation: VERIFY_REPORT_OWNERSHIP,
  subject,
  patientId: id,
});
const invokeResult = (value) => ({
  StatusCode: 200,
  Payload: Buffer.from(JSON.stringify(value)),
});

function accessToken(claims = {}, privateKey = keys.privateKey) {
  const encode = (value) =>
    Buffer.from(JSON.stringify(value)).toString("base64url");
  const signed = `${encode({ alg: "RS256", kid: jwk.kid })}.${encode({
    iss: issuer,
    sub: existingSubject,
    client_id: clientId,
    token_use: "access",
    exp: Math.floor(Date.now() / 1000) + 300,
    "cognito:groups": ["PATIENT"],
    ...claims,
  })}`;
  return `${signed}.${sign("RSA-SHA256", Buffer.from(signed), privateKey).toString("base64url")}`;
}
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
    dispatch: { S: "Sent" },
    authorizationDigest: { S: authorizationDigest(authorization) },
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
  return exportReport(queueEvent({ authorization, ...ids }), context);
}

function runFailure(ids = report) {
  return failReport(
    queueEvent({ authorization, ...ids }, "dms-report-dlq"),
    context,
  );
}

function requestReport(
  ids = report,
  caller = callerArn,
  token = accessToken(),
) {
  return submitReport({
    routeKey: "POST /reports",
    requestContext: { authorizer: { iam: { userArn: caller } } },
    headers: { "x-dms-cognito-access-token": token },
    body: JSON.stringify(ids),
  });
}

function forbidServiceCalls(
  t,
  blocked = ["dynamo", "sqs", "connect", "query", "s3", "lambda"],
) {
  for (const service of blocked) {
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
  owners.clear();
  owners.set(existingSubject, patientId);
  messages.length = 0;
  t.mock.method(SimpleFetcher.prototype, "fetch", async (uri) => {
    assert.equal(uri, `${issuer}/.well-known/jwks.json`);
    return Buffer.from(JSON.stringify({ keys: [jwk] }));
  });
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
    REPORT_PATIENT_SCOPE: "dynamic",
    REPORT_OWNERSHIP_FUNCTION_ARN: ownershipArn,
    REPORT_DLQ_TERMINAL_ENABLED: "true",
    COGNITO_USER_POOL_ID: pool,
    COGNITO_CLIENT_ID: clientId,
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
  services.lambda = async (command) => {
    try {
      return invokeResult(
        await exportReport(JSON.parse(command.input.Payload), context),
      );
    } catch (error) {
      return {
        ...invokeResult({ errorMessage: error.message }),
        FunctionError: "Unhandled",
      };
    }
  };
  services.query = (sql, params) => {
    if (sql.includes("FROM public.users")) {
      assert.match(
        sql,
        /JOIN public.patient_profiles AS p ON p.user_id = u.id/,
      );
      assert.match(sql, /WHERE u.cognito_sub = \$1::uuid/);
      assert.match(sql, /AND p.id = \$2::uuid/);
      assert.equal(params.length, 2);
      return { rows: [{ authorized: owners.get(params[0]) === params[1] }] };
    }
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
    if (command instanceof PutItemCommand) {
      assert.equal(input.ConditionExpression, "attribute_not_exists(reportId)");
      const ids = {
        patientId: input.Item.patientId.S,
        reportId: input.Item.reportId.S,
      };
      if (request(ids)) throw conditionalFailure();
      putRequest(ids, structuredClone(input.Item));
      return {};
    }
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
    if (values[":previous"]) {
      assert.match(
        input.ConditionExpression,
        /authorizationDigest=:previous.*dispatchLeaseUntil<=:now/,
      );
      if (
        item?.status.S !== "Processing" ||
        item.authorizationDigest.S !== values[":previous"].S ||
        !["Pending", "Unknown"].includes(item.dispatch.S) ||
        Number(item.dispatchLeaseUntil.N) > Number(values[":now"].N)
      )
        throw conditionalFailure();
      item.authorizationDigest = values[":digest"];
      item.dispatch = values[":pending"];
      item.dispatchLeaseUntil = values[":lease"];
      return {};
    }
    assert.match(input.ConditionExpression, /authorizationDigest=:digest/);
    if (item?.authorizationDigest?.S !== values[":digest"].S)
      throw conditionalFailure();
    if (values[":dispatch"] || (values[":sent"] && !values[":r"])) {
      if (
        item.status.S !== "Processing" ||
        !(values[":dispatch"] ? ["Pending"] : ["Pending", "Unknown"]).includes(
          item.dispatch.S,
        )
      )
        throw conditionalFailure();
      item.dispatch = values[":dispatch"] ?? values[":sent"];
      if (values[":dispatch"]) item.dispatchLeaseUntil = values[":now"];
      return {};
    }
    const ready = Boolean(values[":r"]);
    const demo = values[":mode"].BOOL;
    const modeCondition = demo
      ? /#d\s*=\s*:mode/
      : /\(#d\s*=\s*:mode OR attribute_not_exists\(#d\)\)/;
    assert.match(input.ConditionExpression, modeCondition);
    assert.match(input.ConditionExpression, /#s\s*=\s*:(p|processing)\b/);
    if (ready)
      assert.match(input.ConditionExpression, /rangeStart=:a AND rangeEnd=:b/);
    if (
      item?.status.S !== "Processing" ||
      (item.demo?.BOOL !== demo && (demo || item.demo !== undefined)) ||
      (ready &&
        (item.dispatch.S !== "Sent" ||
          item.rangeStart.S !== values[":a"].S ||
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
        /failureReason\s*=\s*:reason.*failedAt\s*=\s*:now/,
      );
      item.failedAt = values[":now"];
      item.failureReason = values[":reason"];
    }
    return {};
  };

  services.sqs = (command) => {
    assert.ok(command instanceof SendMessageCommand);
    assert.equal(command.input.QueueUrl, queueUrl);
    messages.push(JSON.parse(command.input.MessageBody));
    return {};
  };

  services.s3 = (command) => {
    const input = command.input;
    assert.equal(input.Bucket, bucket);
    if (command instanceof HeadObjectCommand)
      return { Metadata: objects.get(input.Key)?.Metadata };
    assert.ok(command instanceof PutObjectCommand);
    uploads.push(input);
    assert.equal(input.IfNoneMatch, "*");
    assert.equal(input.ACL, undefined);
    if (input.Key.startsWith("task2/report-events/")) {
      assert.equal(input.ContentType, "application/json");
      assert.equal(input.Body, '{"version":1}');
    } else {
      assert.equal(input.ContentType, "text/csv; charset=utf-8");
      assert.match(input.Metadata.sha256, /^[0-9a-f]{64}$/);
    }
    if (objects.has(input.Key))
      throw Object.assign(new Error("Synthetic object already exists"), {
        $metadata: { httpStatusCode: 412 },
      });
    objects.set(input.Key, input);
    return {};
  };
});

test("completion markers are create-only, follow confirmed Ready, and recover an ambiguous write", async (t) => {
  t.mock.method(console, "warn", () => {});
  t.after(() => {
    delete process.env.ENABLE_REPORT_COMPLETION_MARKERS;
  });
  process.env.ENABLE_REPORT_COMPLETION_MARKERS = "true";
  putRequest();
  const marker = `task2/report-events/${patientId}/${reportId}.json`;
  const send = services.s3;
  let markerWrites = 0;
  services.s3 = (command) => {
    if (command.input.Key !== marker) return send(command);
    assert.equal(request().status.S, "Ready");
    assert.ok(objects.has(fileKey(report)));
    const result = send(command);
    if (++markerWrites === 1) throw new Error("Synthetic lost response");
    return result;
  };
  await runExport();
  assert.ok(objects.has(marker));
  await runExport();
  assert.equal(uploads.filter(({ Key }) => Key === marker).length, 2);
  assert.equal(objects.size, 2);
  assert.equal(queries.length, 1);
});

test("completion markers stay off by default and failed writes or reports never change Ready semantics", async (t) => {
  t.mock.method(console, "warn", () => {});
  t.after(() => {
    delete process.env.ENABLE_REPORT_COMPLETION_MARKERS;
  });
  delete process.env.ENABLE_REPORT_COMPLETION_MARKERS;
  putRequest();
  await runExport();
  assert.equal(uploads.length, 1);
  process.env.ENABLE_REPORT_COMPLETION_MARKERS = "true";
  putRequest(otherReport, { status: { S: "Failed" } });
  await runExport(otherReport);
  assert.equal(uploads.length, 1);
  putRequest(otherReport);
  const send = services.s3;
  const dynamo = services.dynamo;
  services.dynamo = (command) => {
    if (
      command instanceof UpdateItemCommand &&
      command.input.ExpressionAttributeValues[":r"]?.S === "Ready"
    )
      throw new Error("Synthetic Ready transition failure");
    return dynamo(command);
  };
  await assert.rejects(runExport(otherReport), /Report export failed/);
  assert.equal(request(otherReport).status.S, "Processing");
  assert.ok(objects.has(fileKey(otherReport)));
  assert.equal(uploads.length, 2);
  services.dynamo = dynamo;
  services.s3 = (command) => {
    if (command.input.Key.startsWith("task2/report-events/"))
      throw new Error("Synthetic marker failure");
    return send(command);
  };
  await runExport(otherReport);
  assert.equal(request(otherReport).status.S, "Ready");
  assert.equal(objects.size, 2);
});

test("dynamically accepts existing and newly provisioned owners and freezes the window on replay", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: Date.parse(rangeEnd) });
  const recentToken = accessToken({ sub: recentSubject });
  assert.equal(
    (await requestReport(otherReport, callerArn, recentToken)).statusCode,
    403,
  );
  owners.set(recentSubject, otherPatientId);
  const accepted = await requestReport();
  assert.equal(accepted.statusCode, 202);
  assert.equal(
    (await requestReport(otherReport, callerArn, recentToken)).statusCode,
    202,
  );
  assert.equal((await requestReport(otherReport)).statusCode, 403);
  assert.equal(messages.length, 2);
  assert.deepEqual(Object.keys(messages[0]).sort(), [
    "authorization",
    "patientId",
    "reportId",
  ]);
  assert.equal(
    request().authorizationDigest.S,
    authorizationDigest(messages[0].authorization),
  );
  assert.doesNotMatch(
    JSON.stringify(request()),
    new RegExp(messages[0].authorization),
  );
  assert.equal(request().rangeStart.S, rangeStart);
  assert.equal(request().rangeEnd.S, rangeEnd);
  assert.equal(request().dispatch.S, "Sent");

  t.mock.timers.tick(86_400_000);
  assert.equal(
    (await requestReport(otherReport, callerArn, recentToken)).statusCode,
    403,
  );
  assert.deepEqual(await requestReport(), accepted);
  assert.equal(messages.length, 2);
  readings.push(
    glucose("1", rangeStart, "101"),
    glucose("2", rangeStart, "202", {
      patient_id: otherPatientId,
    }),
  );
  const query = services.query;
  services.query = () => {
    throw Error("Temporary export error");
  };
  await assert.rejects(runExport(messages[0]), /Report export failed/);
  services.query = query;
  await runExport(messages[0]);
  await runExport(messages[1]);
  assert.match(objects.get(fileKey(report)).Body, /,101,FASTING/);
  assert.doesNotMatch(objects.get(fileKey(report)).Body, /,202,FASTING/);
  assert.match(objects.get(fileKey(otherReport)).Body, /,202,FASTING/);
  assert.equal((await requestReport()).statusCode, 200);
});

test("accepts a signed non-RFC Cognito subject only for its exact patient profile", async (t) => {
  assert.equal(isUuid(nonRfcSubject), false);
  owners.delete(existingSubject);
  owners.set(nonRfcSubject, patientId);
  owners.set(recentSubject, otherPatientId);
  const query = t.mock.method(services, "query");
  const invoke = t.mock.method(services, "lambda");
  const token = accessToken({ sub: nonRfcSubject });

  const accepted = await requestReport(report, callerArn, token);
  assert.equal(accepted.statusCode, 202);
  assert.deepEqual(JSON.parse(accepted.body), {
    reportId,
    status: "Processing",
  });
  const rejected = await requestReport(otherReport, callerArn, token);
  assert.equal(rejected.statusCode, 403);
  assert.deepEqual(JSON.parse(rejected.body), { error: "Forbidden" });
  assert.deepEqual(
    invoke.mock.calls.map(({ arguments: [command] }) =>
      JSON.parse(command.input.Payload),
    ),
    [
      ownershipEvent(nonRfcSubject),
      ownershipEvent(nonRfcSubject, otherPatientId),
    ],
  );
  assert.deepEqual(
    query.mock.calls.map(({ arguments: [, params] }) => params),
    [
      [nonRfcSubject, patientId],
      [nonRfcSubject, otherPatientId],
    ],
  );
  assert.equal(messages.length, 1);
  assert.equal(request(otherReport), undefined);
});

test("rejects malformed Cognito subjects and keeps application UUID checks strict", async (t) => {
  forbidServiceCalls(t);
  for (const sub of [
    "not-a-subject",
    nonRfcSubject.toUpperCase(),
    `${nonRfcSubject}\n`,
  ]) {
    const response = await requestReport(
      report,
      callerArn,
      accessToken({ sub }),
    );
    assert.equal(response.statusCode, 403);
    assert.deepEqual(JSON.parse(response.body), { error: "Forbidden" });
    assert.deepEqual(JSON.parse(console.error.mock.calls.at(-1).arguments[0]), {
      code: "claims_rejected",
      status: 403,
    });
    await assert.rejects(
      exportReport(ownershipEvent(sub), context),
      /Invalid report ownership event/,
    );
  }
  const token = accessToken({ sub: nonRfcSubject });
  for (const field of ["patientId", "reportId"]) {
    const response = await requestReport(
      { ...report, [field]: nonRfcSubject },
      callerArn,
      token,
    );
    assert.equal(response.statusCode, 400);
    assert.deepEqual(JSON.parse(response.body), {
      error: "Expected two lowercase UUIDs",
    });
  }
  await assert.rejects(
    exportReport(ownershipEvent(nonRfcSubject, nonRfcSubject), context),
    /Invalid report ownership event/,
  );
});

test("rejects missing, expired, incorrectly signed, wrong-client and non-patient credentials", async (t) => {
  forbidServiceCalls(t);
  const wrongKey = generateKeyPairSync("rsa", {
    modulusLength: 2048,
  }).privateKey;
  for (const token of [
    "",
    "invalid.jwt.value",
    accessToken({}, wrongKey),
    accessToken({ exp: Math.floor(Date.now() / 1000) - 1 }),
    accessToken({ client_id: "differentclient" }),
    accessToken({ iss: `${issuer}Different` }),
    accessToken({ token_use: "id" }),
    accessToken({ sub: "not-a-subject" }),
    accessToken({ "cognito:groups": ["PATIENT", "DOCTOR"] }),
    accessToken({ "cognito:groups": ["unknown"] }),
  ]) {
    assert.equal(
      (await requestReport(report, callerArn, token)).statusCode,
      403,
    );
  }
});

test("fails closed for unavailable JWKS or ownership database", async (t) => {
  const dynamo = t.mock.method(services, "dynamo", () => assert.fail());
  const queue = t.mock.method(services, "sqs", () => assert.fail());
  process.env.COGNITO_USER_POOL_ID = `${pool}Cold`;
  const jwks = SimpleFetcher.prototype.fetch;
  jwks.mock.mockImplementationOnce(async (uri) => {
    assert.equal(uri, `${issuer}Cold/.well-known/jwks.json`);
    throw new FetchError("Synthetic JWKS failure");
  });
  assert.equal(
    (
      await requestReport(
        report,
        callerArn,
        accessToken({ iss: `${issuer}Cold` }),
      )
    ).statusCode,
    503,
  );
  process.env.COGNITO_USER_POOL_ID = pool;
  const connect = t.mock.method(services, "connect", () => {
    throw Error("Synthetic DB failure with synthetic_password");
  });
  assert.equal((await requestReport()).statusCode, 503);
  await assert.rejects(exportReport(ownershipEvent(), context), {
    message: "Report ownership lookup failed",
  });
  assert.equal(connect.mock.callCount(), 2);
  assert.deepEqual(
    console.error.mock.calls.map(({ arguments: args }) => args),
    [
      [JSON.stringify({ code: "jwks_unavailable", status: 503 })],
      [JSON.stringify({ code: "invoke_response_invalid", status: 503 })],
    ],
  );
  assert.equal(dynamo.mock.callCount(), 0);
  assert.equal(queue.mock.callCount(), 0);
});

test("invokes the fixed Export target with only the verified subject and profile", async (t) => {
  const token = accessToken();
  const invoke = t.mock.method(services, "lambda", (command, options) => {
    assert.ok(command instanceof InvokeCommand);
    assert.ok(options.abortSignal instanceof AbortSignal);
    assert.deepEqual(command.input, {
      FunctionName: ownershipArn,
      InvocationType: "RequestResponse",
      Payload: Buffer.from(JSON.stringify(ownershipEvent())),
    });
    assert.equal(items.size, 0);
    assert.equal(messages.length, 0);
    return invokeResult(true);
  });
  forbidServiceCalls(t, ["connect", "query", "s3"]);
  for (const key of ["DB_HOST", "DB_PORT", "DB_NAME", "DB_USER", "DB_PASSWORD"])
    delete process.env[key];

  assert.equal((await requestReport(report, callerArn, token)).statusCode, 202);
  assert.equal(
    (await requestReport({ ...report, subject: recentSubject })).statusCode,
    400,
  );
  assert.equal(invoke.mock.callCount(), 1);
  assert.equal(console.info.mock.callCount(), 0);
  assert.deepEqual(console.error.mock.calls[0].arguments, [
    JSON.stringify({ code: "invalid_body", status: 400 }),
  ]);
  assert.equal(console.error.mock.callCount(), 1);
});

test("rejects negative, malformed, and failed Lambda responses before touching report storage", async (t) => {
  forbidServiceCalls(t, ["dynamo", "sqs", "connect", "query", "s3"]);
  const token = accessToken();
  const sensitive = `synthetic_password ${token}`;
  const cases = [
    [403, () => invokeResult(false)],
    [503, () => invokeResult({ authorized: true })],
    [503, () => invokeResult("true")],
    [503, () => ({ StatusCode: 200, Payload: Buffer.from("true{}") })],
    [503, () => ({ StatusCode: 200 })],
    [503, () => ({ ...invokeResult(true), StatusCode: 202 })],
    [503, () => ({ ...invokeResult(true), FunctionError: "Unhandled" })],
    [
      503,
      () => {
        throw Object.assign(Error(sensitive), {
          name: "AccessDeniedException",
        });
      },
    ],
  ];
  for (const [statusCode, invoke] of cases) {
    services.lambda = invoke;
    const response = await requestReport(report, callerArn, token);
    assert.equal(response.statusCode, statusCode);
    assert.ok(!response.body.includes(token));
    assert.ok(!response.body.includes("synthetic_password"));
  }
  assert.equal(console.info.mock.callCount(), 0);
  assert.deepEqual(
    console.error.mock.calls.map(({ arguments: args }) => args),
    [
      [JSON.stringify({ code: "ownership_denied", status: 403 })],
      ...Array.from({ length: 6 }, () => [
        JSON.stringify({ code: "invoke_response_invalid", status: 503 }),
      ]),
      [
        JSON.stringify({
          code: "invoke_rejected",
          status: 503,
          sdkErrorName: "AccessDeniedException",
        }),
      ],
    ],
  );
});

test("times out and aborts a stalled ownership invocation before any report writes", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  forbidServiceCalls(t, ["dynamo", "sqs", "connect", "query", "s3"]);
  const started = Promise.withResolvers();
  const stalled = Promise.withResolvers();
  services.lambda = (_, { abortSignal }) => {
    started.resolve(abortSignal);
    return stalled.promise;
  };
  const pending = requestReport();
  const signal = await started.promise;
  t.mock.timers.tick(12_000);
  assert.equal((await pending).statusCode, 503);
  assert.equal(signal.aborted, true);
  stalled.resolve(invokeResult(true));
});

test("Export performs only the parameterized ownership SELECT for valid lookup events", async (t) => {
  forbidServiceCalls(t, ["dynamo", "sqs", "s3", "lambda"]);
  const query = t.mock.method(services, "query");
  assert.equal(await exportReport(ownershipEvent(), context), true);
  assert.equal(
    await exportReport(
      ownershipEvent(existingSubject, otherPatientId),
      context,
    ),
    false,
  );
  assert.equal(query.mock.callCount(), 2);
  for (const {
    arguments: [sql],
  } of query.mock.calls)
    assert.match(sql.trim(), /^SELECT EXISTS/);
  assert.deepEqual(queries, []);
  assert.equal(ended, 2);
});

test("Export rejects invalid or mixed ownership events before accessing any service", async (t) => {
  forbidServiceCalls(t);
  const valid = ownershipEvent();
  for (const invalid of [
    { ...valid, operation: "verify-report-ownership.v2" },
    { ...valid, subject: "not-a-uuid" },
    { ...valid, patientId: "not-a-uuid" },
    { operation: valid.operation, subject: valid.subject },
    { ...valid, Records: queueEvent(report).Records },
    { ...valid, Records: null },
    { ...valid, dryRun: true },
    { ...valid, callerArn },
  ])
    await assert.rejects(
      exportReport(invalid, context),
      /Invalid report ownership event/,
    );
});

test("rejects unapproved callers and retired or missing live scope", async (t) => {
  forbidServiceCalls(t);
  assert.equal((await requestReport(report, null)).statusCode, 403);
  assert.equal(
    (await requestReport(report, callerArn.replace("synthetic-web/", "other/")))
      .statusCode,
    403,
  );
  for (const scope of ["all", "synthetic", ""]) {
    process.env.REPORT_PATIENT_SCOPE = scope;
    assert.equal((await requestReport()).statusCode, 503);
  }
  process.env.REPORT_PATIENT_SCOPE = "dynamic";
  process.env.REPORT_OWNERSHIP_FUNCTION_ARN = ownershipArn.replace(
    "dms-report-export",
    "other",
  );
  assert.equal((await requestReport()).statusCode, 503);
  process.env.REPORT_OWNERSHIP_FUNCTION_ARN = ownershipArn;
  delete process.env.COGNITO_CLIENT_ID;
  assert.equal((await requestReport()).statusCode, 503);
});

test("recovers a rejected or uncertain dispatch without changing the report window", async () => {
  const send = services.sqs;
  services.sqs = (command) => {
    send(command);
    throw Error("Synthetic ambiguous send");
  };
  assert.equal((await requestReport()).statusCode, 503);
  const first = messages[0];
  const initial = structuredClone(request());
  services.sqs = send;
  assert.equal((await requestReport()).statusCode, 202);
  const second = messages[1];
  assert.notEqual(first.authorization, second.authorization);
  assert.equal(request().rangeStart.S, initial.rangeStart.S);
  assert.equal(request().rangeEnd.S, initial.rangeEnd.S);
  await runExport(first);
  assert.deepEqual(await runFailure(first), { result: "Ignored" });
  assert.equal(request().status.S, "Processing");
  assert.equal(queries.length, 0);
  await runExport(second);
  assert.equal(request().status.S, "Ready");
});

test("recovers an abandoned dispatch lease without letting concurrent retries rotate an active lease", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: Date.parse(rangeEnd) });
  const db = services.dynamo;
  const send = services.sqs;
  services.sqs = () => {
    throw Error("Synthetic send failure without delivery");
  };
  services.dynamo = (command) => {
    if (command.input.ExpressionAttributeValues?.[":dispatch"])
      throw Error("Synthetic crash before releasing lease");
    return db(command);
  };
  assert.equal((await requestReport()).statusCode, 503);
  assert.equal(request().dispatch.S, "Pending");
  services.dynamo = db;
  services.sqs = send;
  assert.equal((await requestReport()).statusCode, 503);
  assert.equal(messages.length, 0);
  t.mock.timers.tick(30_001);
  const replies = await Promise.all([requestReport(), requestReport()]);
  assert.ok(replies.some((response) => response.statusCode === 202));
  assert.equal(messages.length, 1);
  await runExport(messages[0]);
  assert.equal(request().status.S, "Ready");
});

test("worker delivery confirms an uncertain send and prevents rotation", async () => {
  const send = services.sqs;
  services.sqs = (command) => {
    send(command);
    throw Error("Synthetic lost SQS response");
  };
  assert.equal((await requestReport()).statusCode, 503);
  assert.equal(request().dispatch.S, "Unknown");
  const storage = services.s3;
  services.s3 = () => {
    throw Error("Synthetic temporary storage failure");
  };
  await assert.rejects(runExport(messages[0]), /Report export failed/);
  assert.equal(request().dispatch.S, "Sent");
  assert.equal((await requestReport()).statusCode, 202);
  assert.equal(messages.length, 1);
  services.s3 = storage;
  await runExport(messages[0]);
  assert.equal(request().status.S, "Ready");
});

test("intake reconciles a worker that completes before SQS returns", async () => {
  const send = services.sqs;
  services.sqs = async (command) => {
    send(command);
    await runExport(messages[0]);
  };
  const result = await requestReport();
  assert.equal(result.statusCode, 200);
  assert.deepEqual(JSON.parse(result.body), { reportId, status: "Ready" });
  assert.equal(request().dispatch.S, "Sent");
});

test("dry-run intake is side-effect free without live configuration", async (t) => {
  process.env.LIVE = "false";
  delete process.env.REPORT_PATIENT_SCOPE;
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

test("disabling intake leaves accepted jobs eligible for both workers", async () => {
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
  forbidServiceCalls(t);
  await assert.rejects(
    exportReport(queueEvent(report, "other-queue"), context),
    /Report export failed/,
  );
  await assert.rejects(
    failReport(queueEvent(report, "other-queue"), context),
    /Expected one report DLQ record/,
  );
  await exportReport(queueEvent({ patientId }), context);
  assert.deepEqual(await runFailure({ patientId }), { result: "Ignored" });
});

test("preserves the read-only demo probes and ignores legacy queue fixtures", async () => {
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
    { result: "Ignored" },
  );
  assert.equal(request(demoReport).status.S, "Processing");
  assert.equal(request(demoFailure).status.S, "Processing");
  assert.equal(objects.size, 0);
  assert.equal(updates.length, 0);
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

test("same-day glucose reports keep separate windows and CSVs across a retry", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: Date.parse(rangeEnd) });
  readings.push(glucose("1", "2026-12-19T23:00:00.000Z", "101"));
  const first = await requestReport();
  assert.equal(first.statusCode, 202);
  assert.deepEqual(JSON.parse(first.body), { reportId, status: "Processing" });
  await runExport(messages[0]);
  const original = `${header}2026-12-19T23:00:00.000Z,101,FASTING\r\n`;
  assert.equal(objects.get(fileKey(report)).Body, original);

  const measuredAt = "2026-12-20T00:00:30.000Z";
  t.mock.timers.tick(30_000);
  readings.push(
    glucose("2", measuredAt, "120"),
    glucose("3", measuredAt, "130", { patient_id: otherPatientId }),
  );
  t.mock.timers.tick(30_000);
  const next = { patientId, reportId: randomUUID() };
  const second = await requestReport(next);
  assert.equal(second.statusCode, 202);
  assert.deepEqual(JSON.parse(second.body), {
    reportId: next.reportId,
    status: "Processing",
  });

  t.mock.timers.tick(60_000);
  assert.deepEqual(await requestReport(next), second);
  assert.equal(
    (await requestReport(next, callerArn, accessToken({ sub: recentSubject })))
      .statusCode,
    403,
  );
  assert.equal(messages.length, 2);
  await runExport(messages[1]);
  assert.deepEqual(queries, [
    [patientId, rangeStart, rangeEnd],
    [patientId, "2026-12-13T00:01:00.000Z", "2026-12-20T00:01:00.000Z"],
  ]);
  assert.equal(
    objects.get(fileKey(next)).Body,
    `${original}${measuredAt},120,FASTING\r\n`,
  );
  assert.equal(objects.get(fileKey(report)).Body, original);
  assert.equal(request().rangeStart.S, rangeStart);
  assert.equal(request().rangeEnd.S, rangeEnd);
});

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

test("ignores source and DLQ injection without a matching accepted job", async () => {
  putRequest();
  await exportReport(queueEvent(report), context);
  assert.deepEqual(
    await failReport(queueEvent(report, "dms-report-dlq"), context),
    { result: "Ignored" },
  );
  const bad = { ...report, authorization: newJobAuthorization() };
  await runExport(bad);
  assert.deepEqual(await runFailure(bad), { result: "Ignored" });
  await runExport({ ...report, patientId: otherPatientId });
  assert.deepEqual(await runFailure({ ...report, patientId: otherPatientId }), {
    result: "Ignored",
  });
  assert.equal(request().status.S, "Processing");
  const previous = request().authorizationDigest;
  delete request().authorizationDigest;
  await runExport();
  assert.deepEqual(await runFailure(), { result: "Ignored" });
  request().authorizationDigest = previous;
  assert.equal(queries.length, 0);
  assert.equal(uploads.length, 0);
  assert.equal(updates.length, 0);
});

test("keeps valid DLQ messages retryable by default without marking the job Failed", async () => {
  delete process.env.REPORT_DLQ_TERMINAL_ENABLED;
  putRequest();
  await assert.rejects(runFailure(), /Automatic report failure is disabled/);
  assert.equal(request().status.S, "Processing");
  assert.equal(updates.length, 0);
});

test("a stale DLQ delivery cannot fail a job replaced after its lookup", async () => {
  putRequest();
  const send = services.dynamo;
  services.dynamo = (command) => {
    if (command instanceof UpdateItemCommand)
      request().authorizationDigest.S = authorizationDigest(
        newJobAuthorization(),
      );
    return send(command);
  };
  assert.deepEqual(await runFailure(), { result: "Ignored" });
  assert.equal(request().status.S, "Processing");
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
  services.dynamo = (command) => {
    if (command instanceof UpdateItemCommand)
      throw new Error("Synthetic sensitive retry detail");
    return send(command);
  };
  await assert.rejects(runFailure(), {
    message: "Report failure update failed",
  });
  assert.equal(request().status.S, "Processing");
  services.dynamo = send;
  assert.deepEqual(await runFailure(), { result: "Failed" });
});
