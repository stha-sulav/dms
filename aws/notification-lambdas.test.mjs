import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import {
  GetItemCommand,
  PublishCommand,
  services,
  UpdateItemCommand,
} from "./fixtures/report-lambda-mocks.mjs";

const { handler: publish } = await import(
  "./dms-notification-publisher/index.mjs"
);
const { handler: notify } = await import(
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
