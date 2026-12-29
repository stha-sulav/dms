import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import { completionEvent } from "./fixtures/report-completion-event.mjs";
import {
  GetItemCommand,
  PublishCommand,
  ScanCommand,
  services,
  UpdateItemCommand,
} from "./fixtures/report-lambda-mocks.mjs";

const { handler: publish } = await import(
  "./dms-notification-publisher/index.mjs"
);
const { handler: notify } = await import(
  process.env.DMS_TEST_NOTIFICATION_HANDLER ??
    "./dms-notification-handler/index.mjs"
);

const account = "000000000000";
const inboxArn = `arn:aws:sns:us-east-1:${account}:dms-report-inbox`;
const streamArn = `arn:aws:dynamodb:us-east-1:${account}:table/dms-report-requests/stream/2026-12-24T17:52:00.000`;
const context = {
  invokedFunctionArn: `arn:aws:lambda:us-east-1:${account}:function:synthetic-test`,
  awsRequestId: "synthetic-invocation",
};
const patientId = "550e8400-e29b-41d4-a716-446655440000";
const otherPatientId = "550e8400-e29b-41d4-a716-446655440001";
const userId = "550e8400-e29b-41d4-a716-446655440010";
const otherUserId = "550e8400-e29b-41d4-a716-446655440011";
const reportId = "660e8400-e29b-81d4-a716-446655440002";
const report = { patientId, reportId };
const otherReport = { patientId: otherPatientId, reportId };
const profiles = new Map([
  [patientId, userId],
  [otherPatientId, otherUserId],
]);

function dynamoKey(ids) {
  return { patientId: { S: ids.patientId }, reportId: { S: ids.reportId } };
}

function item(ids = report, status = "Ready", extra = {}) {
  return { ...dynamoKey(ids), status: { S: status }, ...extra };
}

function streamEvent(ids = report, previous = "Processing", fields = {}) {
  return {
    Records: [
      {
        eventSource: "aws:dynamodb",
        eventSourceARN: streamArn,
        eventName: "MODIFY",
        dynamodb: {
          Keys: dynamoKey(ids),
          OldImage: { status: { S: previous } },
          NewImage: item(ids, "Ready", fields),
        },
      },
    ],
  };
}

function inboxEvent(ids = report, topic = inboxArn) {
  return {
    Records: [
      {
        EventSource: "aws:sns",
        Sns: {
          TopicArn: topic,
          Message: JSON.stringify({ type: "REPORT_READY", ...ids }),
        },
      },
    ],
  };
}

let registrations;
let notifications;
let publications;
let lookups;
let updates;
let connects;
let closes;
const partitionKey = ({ patientId, reportId }) => `${patientId}/${reportId}`;

beforeEach((t) => {
  const config = {
    PUBLISH_MODE: "live",
    INBOX_TOPIC_ARN: inboxArn,
    ENABLE_WRITES: "true",
    DB_HOST: "synthetic.example.test",
    DB_PORT: "5432",
    DB_NAME: "synthetic",
    DB_USER: "synthetic",
    DB_PASSWORD: "synthetic",
  };
  Object.assign(process.env, config);
  t.after(() => {
    for (const key of Object.keys(config)) delete process.env[key];
  });
  t.mock.method(console, "info", () => {});
  registrations = new Map([
    [partitionKey(report), item()],
    [partitionKey(otherReport), item(otherReport)],
  ]);
  notifications = new Map();
  publications = [];
  lookups = [];
  updates = [];
  connects = 0;
  closes = 0;

  services.dynamo = async (command) => {
    const input = command.input;
    assert.equal(input.TableName, "dms-report-requests");
    const ids = {
      patientId: input.Key.patientId.S,
      reportId: input.Key.reportId.S,
    };
    const row = registrations.get(partitionKey(ids));
    if (command instanceof GetItemCommand) {
      assert.equal(input.ConsistentRead, true);
      lookups.push(ids);
      return { Item: structuredClone(row) };
    }
    assert.ok(command instanceof UpdateItemCommand);
    updates.push(input);
    const names = input.ExpressionAttributeNames;
    const values = input.ExpressionAttributeValues;
    if (input.UpdateExpression.startsWith("SET #l")) {
      assert.match(
        input.ConditionExpression,
        /#s = :ready AND attribute_not_exists\(#m\) AND/,
      );
      if (row?.status.S !== values[":ready"].S || row[names["#m"]])
        throw Object.assign(new Error("Synthetic condition"), {
          name: "ConditionalCheckFailedException",
        });
      row[names["#l"]] = values[":expiry"];
      row[names["#o"]] = values[":owner"];
    } else {
      assert.equal(input.UpdateExpression, "SET #m = :id REMOVE #l, #o");
      assert.equal(input.ConditionExpression, "#s = :ready AND #o = :owner");
      assert.deepEqual(row[names["#o"]], values[":owner"]);
      row[names["#m"]] = values[":id"];
      delete row[names["#l"]];
      delete row[names["#o"]];
    }
    return {};
  };
  services.sns = async (command) => {
    assert.ok(command instanceof PublishCommand);
    publications.push(command.input);
    return { MessageId: "synthetic-publication" };
  };
  services.connect = (options) => {
    assert.deepEqual(options.ssl, { rejectUnauthorized: true });
    connects++;
  };
  services.end = () => {
    closes++;
  };
  services.query = (sql, params) => {
    assert.match(
      sql,
      /SELECT user_id FROM public\.patient_profiles WHERE id = \$1::uuid/,
    );
    assert.match(sql, /INSERT INTO public\.notifications/);
    assert.match(sql, /SELECT user_id,'SYSTEM','Your report is ready'/);
    assert.match(sql, /'SENT',\$2,now\(\)/);
    assert.match(sql, /ON CONFLICT \(deduplication_key\) DO NOTHING/);
    assert.equal(params.length, 2);
    const [profile, deduplicationKey] = params;
    const user = profiles.get(profile);
    if (!user) return { rows: [{ found: false, inserted: false }] };
    if (notifications.has(deduplicationKey))
      return { rows: [{ found: true, inserted: false }] };
    notifications.set(deduplicationKey, user);
    return { rows: [{ found: true, inserted: true }] };
  };
});

test("live publisher forwards only Ready transition UUID keys to the inbox topic and deduplicates stream retries", async () => {
  const event = streamEvent(report, "Processing", {
    privateFixture: { S: "synthetic private detail" },
  });
  assert.deepEqual(await publish(event, context), { published: 1 });
  assert.deepEqual(await publish(event, context), { published: 0 });
  assert.deepEqual(await publish(streamEvent(report, "Ready"), context), {
    published: 0,
  });
  assert.deepEqual(publications, [
    {
      TopicArn: inboxArn,
      Message: JSON.stringify({ type: "REPORT_READY", ...report }),
    },
  ]);
  assert.equal(
    registrations.get(partitionKey(report)).sns_liveInboxId.S,
    "synthetic-publication",
  );
  assert.equal(updates.length, 3);
});

test("the publisher keeps live records out of demo topics and skips demo records in live mode", async () => {
  const before = await publish({ dryRun: true }, context);
  assert.deepEqual(before, {
    mode: "DRY_RUN",
    planned: 2,
    unrelated: 0,
    published: 0,
  });
  process.env.PUBLISH_MODE = "demo";
  assert.deepEqual(await publish(streamEvent(), context), { published: 0 });
  process.env.PUBLISH_MODE = "live";
  const demo = { patientId: "demo-patient-04", reportId: "demo-report-07" };
  assert.deepEqual(await publish(streamEvent(demo), context), { published: 0 });
  assert.deepEqual(
    await publish(
      streamEvent(report, "Processing", { demo: { BOOL: true } }),
      context,
    ),
    { published: 0 },
  );
  assert.equal(updates.length, 0);
  assert.equal(publications.length, 0);
});

test("the handler resolves each registered profile owner and deduplicates concurrent deliveries", async () => {
  const first = inboxEvent({
    ...report,
    userId: otherUserId,
    email: "ignored@example.test",
  });
  const results = await Promise.all([notify(first), notify(first)]);
  assert.deepEqual(results.map(({ status }) => status).sort(), [
    "DUPLICATE",
    "INSERTED",
  ]);
  assert.deepEqual(await notify(inboxEvent(otherReport)), {
    status: "INSERTED",
  });
  assert.deepEqual(lookups, [report, report, otherReport]);
  assert.deepEqual(
    [...notifications],
    [
      [`report-ready:${patientId}:${reportId}`, userId],
      [`report-ready:${otherPatientId}:${reportId}`, otherUserId],
    ],
  );
  assert.equal(connects, 3);
  assert.equal(closes, 3);
});

test("invalid IDs and events from another topic are rejected before any datastore call", async () => {
  for (const ids of [
    { ...report, patientId: userId.toUpperCase() },
    { ...report, patientId: "invalid-patient" },
    { ...report, reportId: "demo-report-07" },
    { ...report, reportId: 123 },
  ]) {
    await assert.rejects(notify(inboxEvent(ids)), /failed at validate/);
    await assert.rejects(
      publish(streamEvent(ids), context),
      /Check mode or keys|Missing keys/,
    );
  }
  await assert.rejects(
    notify(inboxEvent(report, inboxArn.replace("inbox", "ready"))),
    /failed at validate/,
  );
  assert.equal(lookups.length, 0);
  assert.equal(updates.length, 0);
  assert.equal(connects, 0);
});

test("missing, non-Ready, demo and mismatched reports cannot create an inbox notification", async () => {
  for (const row of [
    undefined,
    item(report, "Processing"),
    item(report, "Failed"),
    item(otherReport),
    item({ ...report, reportId: "660e8400-e29b-81d4-a716-446655440003" }),
    item(report, "Ready", { demo: { BOOL: true } }),
  ]) {
    registrations.set(partitionKey(report), row);
    await assert.rejects(notify(inboxEvent()), /failed at verify report/);
  }
  assert.equal(connects, 0);
  assert.equal(notifications.size, 0);
});

test("the live-write guard fails closed and direct dry-run parses without writes", async () => {
  delete process.env.ENABLE_WRITES;
  await assert.rejects(notify(inboxEvent()), /failed at validate/);
  process.env.ENABLE_WRITES = "false";
  await assert.rejects(notify(inboxEvent()), /failed at validate/);
  assert.deepEqual(await notify({ dryRun: true }), {
    mode: "DRY_RUN",
    sampleParsed: true,
    databaseWrites: 0,
  });
  assert.equal(connects, 0);
  assert.equal(lookups.length, 0);
});

test("missing owner and database failures are retryable and expose only the failure stage", async () => {
  const query = services.query;
  const unlinked = {
    ...report,
    patientId: "550e8400-e29b-41d4-a716-446655440099",
  };
  registrations.set(partitionKey(unlinked), item(unlinked));
  await assert.rejects(notify(inboxEvent(unlinked)), {
    message: "Inbox notification failed at database",
  });
  services.query = () => {
    throw new Error("Synthetic private SQL details");
  };
  await assert.rejects(notify(inboxEvent()), {
    message: "Inbox notification failed at database",
  });
  assert.equal(notifications.size, 0);
  assert.equal(closes, 2);
  services.query = query;
  assert.deepEqual(await notify(inboxEvent()), { status: "INSERTED" });
  assert.equal(notifications.size, 1);
});

test("DynamoDB verification failure keeps PostgreSQL untouched", async () => {
  services.dynamo = async () => {
    throw new Error("Synthetic private provider details");
  };
  await assert.rejects(notify(inboxEvent()), {
    message: "Inbox notification failed at verify report",
  });
  assert.equal(connects, 0);
});

test("the SNS inbox demo remains available with SNS writes disabled", async () => {
  process.env.ENABLE_WRITES = "false";
  const event = inboxEvent();
  event.Records[0].Sns.Message = "INBOX_TEST";
  assert.deepEqual(await notify(event), {
    mode: "SNS_TEST",
    databaseWrites: 0,
  });
  assert.equal(lookups.length, 0);
  assert.equal(connects, 0);
});

const ruleArn = `arn:aws:events:us-east-1:${account}:rule/dms-report-notification-reconcile`;
const cutoff = "2026-12-25T00:00:00.000Z";
const schedule = {
  version: "0",
  source: "aws.events",
  "detail-type": "Scheduled Event",
  region: "us-east-1",
  account,
  resources: [ruleArn],
  detail: {},
};
const timeBudget = { getRemainingTimeInMillis: () => 120_000 };

function readyReport(ids, extra = {}) {
  return item(ids, "Ready", {
    fileKey: { S: `task2/reports/${ids.patientId}/${ids.reportId}.csv` },
    updatedAt: { S: cutoff },
    ...extra,
  });
}

function scheduledFixture(t, pages = [[report, otherReport]]) {
  const config = {
    REPORT_RECONCILE_RULE_ARN: ruleArn,
    REPORT_RECONCILE_CUTOFF: cutoff,
    REPORT_RECONCILE_SCOPE: "synthetic",
    ENABLE_SCHEDULED_WRITES: "true",
  };
  Object.assign(process.env, config, { ENABLE_WRITES: "false" });
  t.after(() => {
    for (const key of Object.keys(config)) delete process.env[key];
  });
  for (const ids of pages.flat()) {
    registrations.set(partitionKey(ids), readyReport(ids));
  }
  const realGet = services.dynamo;
  const scans = [];
  let checkpoint;
  services.dynamo = async (command) => {
    const input = command.input;
    assert.equal(input.TableName, "dms-report-requests");
    if (command instanceof ScanCommand) {
      assert.match(
        input.FilterExpression,
        /#status = :ready AND updatedAt >= :cutoff/,
      );
      assert.equal(input.ExpressionAttributeValues[":cutoff"].S, cutoff);
      assert.ok(input.Limit >= 1 && input.Limit <= 10);
      const page = input.ExclusiveStartKey
        ? pages.findIndex((ids) =>
            ids.some(
              (id) =>
                id.reportId === input.ExclusiveStartKey.reportId.S &&
                id.patientId === input.ExclusiveStartKey.patientId.S,
            ),
          ) + 1
        : 0;
      scans.push({ page, limit: input.Limit });
      return {
        Items: pages[page].map((ids) =>
          structuredClone(registrations.get(partitionKey(ids))),
        ),
        LastEvaluatedKey:
          page + 1 < pages.length ? dynamoKey(pages[page].at(-1)) : undefined,
      };
    }
    if (input.Key.patientId.S !== "notification-reconciliation")
      return realGet(command);
    if (command instanceof GetItemCommand) {
      assert.equal(input.ConsistentRead, true);
      return { Item: structuredClone(checkpoint) };
    }
    assert.ok(command instanceof UpdateItemCommand);
    const values = input.ExpressionAttributeValues;
    assert.equal(
      input.ConditionExpression,
      values[":previous"]
        ? "#revision = :previous"
        : "attribute_not_exists(#revision)",
    );
    if (checkpoint?.revision.S !== values[":previous"]?.S)
      throw Object.assign(new Error("Synthetic overlap"), {
        name: "ConditionalCheckFailedException",
      });
    checkpoint = {
      revision: values[":next"],
      cutoff: values[":cutoff"],
      cursor: values[":cursor"],
    };
    return {};
  };
  return scans;
}

test("completion inbox and scheduled recovery share the owner insert and deduplication", async (t) => {
  scheduledFixture(t, [[report, otherReport]]);
  const event = completionEvent(patientId, reportId);
  t.after(() => {
    delete process.env.ENABLE_EVENT_INBOX_WRITES;
  });
  delete process.env.ENABLE_EVENT_INBOX_WRITES;
  assert.deepEqual(await notify(event, timeBudget), { mode: "DISABLED" });
  assert.equal(notifications.size, 0);

  process.env.ENABLE_EVENT_INBOX_WRITES = "true";
  const results = await Promise.all([
    notify(event, timeBudget),
    notify(event, timeBudget),
    notify(schedule, timeBudget),
  ]);
  assert.equal(results[0].mode, "EVENT_INBOX");
  assert.equal(results[1].mode, "EVENT_INBOX");
  assert.equal(results[2].mode, "SCHEDULED");
  // The second report has no marker or event and is recovered by the sweep.
  assert.deepEqual(
    notifications,
    new Map([
      [`report-ready:${patientId}:${reportId}`, userId],
      [`report-ready:${otherPatientId}:${reportId}`, otherUserId],
    ]),
  );
  assert.deepEqual(await notify(event, timeBudget), {
    mode: "EVENT_INBOX",
    status: "DUPLICATE",
  });
  assert.equal(connects, closes);
});

test("completion inbox rejects invalid envelopes and rechecks report eligibility", async (t) => {
  scheduledFixture(t, [[report]]);
  process.env.ENABLE_EVENT_INBOX_WRITES = "true";
  process.env.ENABLE_SCHEDULED_WRITES = "false";
  t.after(() => {
    delete process.env.ENABLE_EVENT_INBOX_WRITES;
  });
  const event = completionEvent(patientId, reportId);
  for (const invalid of [
    { ...event, "detail-type": "Object Deleted" },
    { ...event, account: "000000000000" },
    {
      ...event,
      detail: { ...event.detail, bucket: { name: "another-bucket" } },
    },
    ...[
      `${event.detail.object.key}/extra`,
      `${event.detail.object.key}\n`,
      event.detail.object.key.replace(reportId, "invalid"),
    ].map((key) => ({
      ...event,
      detail: { ...event.detail, object: { key } },
    })),
  ]) {
    await assert.rejects(
      notify(invalid, timeBudget),
      /Invalid report completion/,
    );
  }
  assert.equal(lookups.length, 0);
  process.env.REPORT_RECONCILE_SCOPE = "other";
  await assert.rejects(
    notify(event, timeBudget),
    /Invalid event notification configuration/,
  );
  process.env.REPORT_RECONCILE_SCOPE = "synthetic";
  for (const fields of [
    { status: { S: "Processing" } },
    { demo: { BOOL: true } },
    { fileKey: { S: "wrong" } },
    { patientId: { S: otherPatientId } },
    { updatedAt: { S: "2026-12-24T23:59:59.999Z" } },
  ]) {
    registrations.set(partitionKey(report), readyReport(report, fields));
    assert.equal((await notify(event, timeBudget)).status, "IGNORED");
  }
  registrations.delete(partitionKey(report));
  assert.equal((await notify(event, timeBudget)).status, "IGNORED");
  assert.equal(connects, 0);
  registrations.set(partitionKey(report), readyReport(report));
  assert.equal((await notify(event, timeBudget)).status, "INSERTED");
});

test("scheduled writes default off and require a separate synthetic deployment scope", async (t) => {
  const scans = scheduledFixture(t);
  delete process.env.ENABLE_SCHEDULED_WRITES;
  process.env.ENABLE_WRITES = "true";
  assert.deepEqual(await notify(schedule, timeBudget), { mode: "DISABLED" });
  process.env.ENABLE_SCHEDULED_WRITES = "true";
  delete process.env.REPORT_RECONCILE_SCOPE;
  await assert.rejects(
    notify(schedule, timeBudget),
    /invalid scheduled notification configuration/i,
  );
  process.env.REPORT_RECONCILE_SCOPE = "synthetic";
  process.env.REPORT_RECONCILE_CUTOFF = "invalid";
  await assert.rejects(
    notify(schedule, timeBudget),
    /invalid scheduled notification configuration/i,
  );
  assert.deepEqual(scans, []);
  assert.equal(connects, 0);
});

test("scheduled EventBridge envelopes reject incorrect sources, accounts, rules and payloads", async (t) => {
  const scans = scheduledFixture(t);
  for (const override of [
    { version: null },
    { "detail-type": "Other Event" },
    { account: "111111111111" },
    { region: "us-west-2" },
    { resources: [`${ruleArn}-different`] },
    { resources: ruleArn },
    { resources: [ruleArn, ruleArn] },
    { detail: { patientId, reportId } },
    { detail: [] },
    { Records: [] },
  ]) {
    await assert.rejects(
      notify({ ...schedule, ...override }, timeBudget),
      /invalid scheduled notification event/i,
    );
  }
  await assert.rejects(
    notify({ ...schedule, source: "aws.s3" }, timeBudget),
    /invalid report completion event/i,
  );
  assert.deepEqual(scans, []);
  assert.equal(connects, 0);
});

test("scheduled reconciliation resolves current owners and deduplicates overlapping runs", async (t) => {
  const scans = scheduledFixture(t, [[report], [otherReport]]);
  const owner = profiles.get(otherPatientId);
  profiles.delete(otherPatientId);
  t.after(() => profiles.set(otherPatientId, owner));
  assert.deepEqual(
    (
      await Promise.allSettled([
        notify(
          { ...schedule, patientId: otherPatientId, reportId },
          timeBudget,
        ),
        notify(schedule, timeBudget),
      ])
    )
      .map(({ status }) => status)
      .sort(),
    ["fulfilled", "rejected"],
  );
  assert.equal(notifications.size, 1);
  profiles.set(otherPatientId, owner);
  await notify(schedule, timeBudget);
  await notify(schedule, timeBudget);
  assert.deepEqual(
    [...notifications],
    [
      [`report-ready:${patientId}:${reportId}`, userId],
      [`report-ready:${otherPatientId}:${reportId}`, otherUserId],
    ],
  );
  assert.ok(scans.some(({ page }) => page === 1));
  assert.equal(connects, closes);
});

test("scheduled reconciliation keeps a dismissed report notification deduplicated", async (t) => {
  scheduledFixture(t, [[report]]);
  const key = `report-ready:${patientId}:${reportId}`;
  const dismissed = { userId, dismissedAt: cutoff };
  notifications.set(key, dismissed);

  const result = await notify(schedule, timeBudget);
  assert.equal(result.inserted, 0);
  assert.equal(result.duplicate, 1);
  assert.deepEqual(notifications, new Map([[key, dismissed]]));
});

test("scheduled reconciliation ignores invalid, demo, pre-cutoff and unverified reports", async (t) => {
  const cases = [
    { status: { S: "Processing" } },
    { status: { S: "Failed" } },
    { demo: { BOOL: true } },
    { updatedAt: { S: "2026-12-24T23:59:59.999Z" } },
    { updatedAt: { S: "invalid" } },
    { fileKey: { S: "task2/originals/private.csv" } },
    { patientId: { S: "invalid" } },
  ];
  const ids = cases.map((_, i) => ({
    patientId,
    reportId: `660e8400-e29b-81d4-a716-44665544001${i}`,
  }));
  scheduledFixture(t, [[...ids, report, otherReport]]);
  for (const [i, id] of ids.entries()) {
    registrations.set(partitionKey(id), readyReport(id, cases[i]));
  }
  const read = services.dynamo;
  services.dynamo = (command) =>
    command instanceof GetItemCommand &&
    command.input.Key.patientId.S === otherPatientId
      ? { Item: item(otherReport, "Failed") }
      : read(command);
  assert.equal((await notify(schedule, timeBudget)).inserted, 1);
  assert.deepEqual(lookups, [report]);
  assert.equal(notifications.size, 1);
});

test("scheduled reconciliation checkpoints bounded sweeps and retries a failed insert", async (t) => {
  const reports = Array.from({ length: 12 }, (_, i) => ({
    patientId,
    reportId: `660e8400-e29b-81d4-a716-${String(i).padStart(12, "0")}`,
  }));
  const scans = scheduledFixture(
    t,
    reports.map((id) => [id]),
  );
  const query = services.query;
  services.query = () => {
    services.query = query;
    throw new Error("Synthetic private database failure");
  };
  let checks = 0;
  await assert.rejects(
    notify(schedule, {
      getRemainingTimeInMillis: () => (++checks === 1 ? 25_000 : 500),
    }),
    { message: "Scheduled notification failed at delivery" },
  );
  assert.deepEqual(scans, [{ page: 0, limit: 1 }]);
  assert.equal((await notify(schedule, timeBudget)).state, "continued");
  assert.equal(notifications.size, 10);
  assert.equal((await notify(schedule, timeBudget)).state, "complete");
  assert.equal(notifications.size, 11);
  assert.equal(scans.at(-1).page, 11);
  await notify(schedule, timeBudget);
  assert.equal(notifications.size, 12);
  await assert.rejects(
    notify(schedule, { getRemainingTimeInMillis: () => 500 }),
    /checkpoint/,
  );
});

test("scheduled reconciliation resumes after checkpoint failure following an insert", async (t) => {
  const scans = scheduledFixture(t, [[report], [otherReport]]);
  const send = services.dynamo;
  services.dynamo = async (command) => {
    if (command instanceof UpdateItemCommand) {
      services.dynamo = send;
      throw new Error("Synthetic failure before checkpoint commit");
    }
    return send(command);
  };
  await assert.rejects(notify(schedule, timeBudget), /failed at checkpoint/);
  assert.equal(notifications.size, 1);
  const retry = await notify(schedule, timeBudget);
  assert.equal(retry.duplicate, 1);
  assert.equal(retry.inserted, 1);
  assert.deepEqual(
    scans.map(({ page }) => page),
    [0, 0, 1],
  );
  assert.equal(notifications.size, 2);
});
