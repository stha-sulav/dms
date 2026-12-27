import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { registerHooks } from "node:module";
import { test } from "node:test";
import { completionEvent } from "../fixtures/report-completion-event.mjs";

const publisher =
  process.env.DMS_TEST_NOTIFICATION_PUBLISHER ??
  new URL("./index.mjs", import.meta.url).href;
const servicesUrl = new URL("./email-services.mjs", publisher).href;
let fixture;
export class DynamoDBClient {
  send(command) {
    return fixture.dynamo(command);
  }
  destroy() {}
}
export class SNSClient {
  send(command) {
    return fixture.sns(command);
  }
  destroy() {}
}
export class LambdaClient {
  async send({ input }) {
    const { operation, subject, patientId } = JSON.parse(
      Buffer.from(input.Payload).toString(),
    );
    assert.equal(operation, "verify-report-ownership.v1");
    assert.match(input.FunctionName, /:function:dms-report-export$/);
    const patient = fixture.people.get(patientId);
    return {
      StatusCode: 200,
      Payload: Buffer.from(
        JSON.stringify(patient?.subject === subject && patient.owned),
      ),
    };
  }
  destroy() {}
}
export class CognitoIdentityProviderClient {
  async send({ input, name }) {
    const patient = [...fixture.people.values()].find(
      (row) => row.username === input.Username,
    );
    if (name === "AdminListGroupsForUserCommand")
      return {
        Groups: (patient?.groups ?? []).map((GroupName) => ({ GroupName })),
      };
    return {
      Username: patient?.username,
      Enabled: patient?.enabled,
      UserAttributes: Object.entries({
        sub: patient?.returnedSubject ?? patient?.subject,
        email: patient?.email,
        email_verified: String(patient?.verified),
      }).map(([Name, Value]) => ({ Name, Value })),
    };
  }
  destroy() {}
}
export class JwtBaseError extends Error {}
export class FetchError extends Error {}
export class WaitPeriodNotYetEndedJwkError extends Error {}
export const CognitoJwtVerifier = {
  create(config) {
    assert.equal(config.tokenUse, "access");
    return {
      async verify(token) {
        const patient = [...fixture.people.values()].find(
          (row) => row.token === token,
        );
        if (!patient) throw new JwtBaseError();
        return {
          sub: patient.subject,
          username: patient.username,
          "cognito:groups": ["PATIENT"],
        };
      },
    };
  },
};
class Command {
  constructor(input) {
    this.input = input;
    this.name = this.constructor.name;
  }
}
export class AdminGetUserCommand extends Command {}
export class AdminListGroupsForUserCommand extends Command {}
export class InvokeCommand extends Command {}
export class GetItemCommand extends Command {}
export class ScanCommand extends Command {}
export class UpdateItemCommand extends Command {}
export class GetTopicAttributesCommand extends Command {}
export class CreateTopicCommand extends Command {}
export class SubscribeCommand extends Command {}
export class ListSubscriptionsByTopicCommand extends Command {}
export class PublishCommand extends Command {}

const mockModules = new Set([
  "@aws-sdk/client-dynamodb",
  "@aws-sdk/client-sns",
  "@aws-sdk/client-cognito-identity-provider",
  "@aws-sdk/client-lambda",
  "aws-jwt-verify",
  "aws-jwt-verify/error",
]);
registerHooks({
  resolve(specifier, context, nextResolve) {
    if (
      [publisher, servicesUrl].includes(context.parentURL) &&
      mockModules.has(specifier)
    )
      return { url: import.meta.url, shortCircuit: true };
    return nextResolve(specifier, context);
  },
});
const { handler } = await import(publisher);
const region = "us-east-1";
const account = "018872551527";
const role = `arn:aws:iam::${account}:role/TestRole`;
const rule = `arn:aws:events:${region}:${account}:rule/email-test`;
const context = {
  invokedFunctionArn: `arn:aws:lambda:${region}:${account}:function:publisher-test`,
  getRemainingTimeInMillis: () => 120000,
};
const schedule = {
  version: "0",
  source: "aws.events",
  "detail-type": "Scheduled Event",
  region,
  account,
  resources: [rule],
  detail: {},
};
const id = (i) => `550e8400-e29b-41d4-a716-${String(i).padStart(12, "0")}`;
const topicPrefix = `arn:aws:sns:${region}:${account}:dms-report-email-auto-`;
const cutoff = "2026-12-25T00:00:00.000Z";
const reportTime = "2099-01-01T00:00:00.000Z";
const hash = (text) => createHash("sha256").update(text).digest("hex");
const attr = (S) => ({ S });
const keyOf = ({ patientId, reportId }) => `${patientId.S}/${reportId.S}`;
const patient = (i) => ({
  id: id(i),
  subject: `aaaaaaaa-bbbb-0000-0000-${String(i).padStart(12, "0")}`,
  username: `fictional-${i}`,
  token: `fixture.token.${i}`,
  email: `fictional-${i}@example.test`,
  enabled: true,
  verified: true,
  groups: ["PATIENT"],
  owned: true,
});
const report = (p, i, fields = {}) => ({
  patientId: attr(p.id),
  reportId: attr(id(i)),
  status: attr("Ready"),
  updatedAt: attr(reportTime),
  fileKey: attr(`task2/reports/${p.id}/${id(i)}.csv`),
  ...fields,
});
const conflict = () =>
  Object.assign(new Error("Synthetic conflict"), {
    name: "ConditionalCheckFailedException",
  });

function setup(t) {
  const config = {
    PUBLISH_MODE: "demo",
    ENABLE_REPORT_EMAIL_ENROLLMENT: "true",
    ENABLE_SCHEDULED_EMAIL_WRITES: "true",
    REPORT_EMAIL_RULE_ARN: rule,
    REPORT_EMAIL_CUTOFF: cutoff,
    REPORT_EMAIL_API_ID: "sample-api",
    REPORT_EMAIL_INVOKER_ROLE_ARN: role,
    REPORT_EMAIL_OWNERSHIP_LAMBDA_ARN: `arn:aws:lambda:${region}:${account}:function:dms-report-export`,
    COGNITO_USER_POOL_ID: "us-east-1_Synthetic",
    COGNITO_CLIENT_ID: "syntheticclient",
  };
  for (const [key, value] of Object.entries(config)) {
    const previous = process.env[key];
    process.env[key] = value;
    t.after(() => {
      if (previous === undefined) delete process.env[key];
      else process.env[key] = previous;
    });
  }
  const logs = [];
  t.mock.method(console, "info", (...args) => logs.push(args));
  const first = patient(1);
  const second = patient(2);
  const people = new Map([[first.id, first]]);
  const table = new Map();
  const topics = new Map();
  const messages = [];
  const operations = [];
  const faults = {};
  const scans = [];
  const registryKey = (p) => `notification-email-registry-v1/${p.id}`;
  const registry = (p) => JSON.parse(table.get(registryKey(p)).enrollment.S);
  function confirmed(p) {
    const name = registry(p).topicArn;
    topics.get(name)[0].SubscriptionArn = `${name}:${id(30)}`;
    return name;
  }
  const result = (response) => JSON.parse(response.body);
  const request = (p, action, extra = {}, eventExtra = {}) =>
    handler(
      {
        version: "2.0",
        routeKey: "POST /report-email/preferences",
        rawPath: "/report-email/preferences",
        rawQueryString: "",
        requestContext: {
          apiId: "sample-api",
          http: { method: "POST" },
          authorizer: {
            iam: {
              userArn: `arn:aws:sts::${account}:assumed-role/TestRole/app`,
            },
          },
        },
        headers: { "x-dms-cognito-access-token": p.token },
        body: JSON.stringify({
          patientId: p.id,
          action,
          ...(action === "enable" && { consent: true }),
          ...extra,
        }),
        ...eventExtra,
      },
      context,
    );
  fixture = {
    people,
    async dynamo({ input, name }) {
      assert.equal(input.TableName, "dms-report-requests");
      if (name === "ScanCommand") {
        assert.ok(input.Limit > 0 && input.Limit <= 10);
        const rows = [...table.values()].filter((row) => row.status?.S);
        const index = input.ExclusiveStartKey
          ? rows.findIndex(
              (row) => keyOf(row) === keyOf(input.ExclusiveStartKey),
            ) + 1
          : 0;
        scans.push(index);
        const items = rows.slice(index, index + input.Limit);
        const last = items.at(-1);
        return {
          Items: structuredClone(items),
          ...(index + items.length < rows.length && {
            LastEvaluatedKey: {
              patientId: last.patientId,
              reportId: last.reportId,
            },
          }),
        };
      }
      const key = keyOf(input.Key);
      const row = table.get(key);
      if (name === "GetItemCommand") {
        assert.equal(input.ConsistentRead, true);
        if (
          (faults.revokeBeforeFinalRead || faults.reviseBeforeFinalRead) &&
          input.Key.patientId.S === "notification-email-registry-v1" &&
          [...table.values()].some((item) => item.sns_scheduledEmailLease)
        ) {
          const entry = JSON.parse(row.enrollment.S);
          if (faults.reviseBeforeFinalRead) {
            faults.reviseBeforeFinalRead = false;
            row.revision = attr(id(400));
            row.enrollment.S = JSON.stringify({ ...entry, revision: id(400) });
          } else {
            faults.revokeBeforeFinalRead = false;
            row.enrollment.S = JSON.stringify({ ...entry, consent: false });
          }
        }
        return { Item: structuredClone(row) };
      }
      const values = input.ExpressionAttributeValues;
      if (values[":record"]) {
        if (row?.revision?.S !== values[":previous"]?.S) throw conflict();
        table.set(key, {
          revision: values[":revision"],
          enrollment: values[":record"],
        });
      } else if (values[":next"]) {
        if (faults.checkpoint) throw new Error("Synthetic checkpoint error");
        if (row?.revision?.S !== values[":previous"]?.S) throw conflict();
        table.set(key, {
          revision: values[":next"],
          cutoff: values[":cutoff"],
          cursor: values[":cursor"],
        });
      } else if (values[":expiry"]) {
        if (
          row.sns_scheduledEmailId ||
          Number(row.sns_scheduledEmailLease?.N) >= Number(values[":now"].N)
        )
          throw conflict();
        row.sns_scheduledEmailLease = values[":expiry"];
        row.sns_scheduledEmailOwner = values[":owner"];
      } else {
        if (faults.marker) throw new Error("Synthetic marker error");
        assert.equal(row.sns_scheduledEmailOwner.S, values[":owner"].S);
        row.sns_scheduledEmailId = values[":id"];
        delete row.sns_scheduledEmailLease;
        delete row.sns_scheduledEmailOwner;
      }
      return {};
    },
    async sns({ input, name }) {
      const arn =
        input.TopicArn ?? `arn:aws:sns:${region}:${account}:${input.Name}`;
      operations.push(name);
      if (name === "GetTopicAttributesCommand") {
        if (!topics.has(arn))
          throw Object.assign(new Error("Synthetic missing topic"), {
            name: "NotFoundException",
          });
        return { Attributes: { TopicArn: arn } };
      }
      if (name === "CreateTopicCommand") {
        if (!topics.has(arn)) topics.set(arn, []);
        if (faults.create) throw new Error("Synthetic lost topic response");
        return { TopicArn: arn };
      }
      if (name === "ListSubscriptionsByTopicCommand")
        return { Subscriptions: structuredClone(topics.get(arn)) };
      if (name === "SubscribeCommand") {
        assert.equal(input.Protocol, "email");
        topics.get(arn).push({
          TopicArn: arn,
          Protocol: input.Protocol,
          Endpoint: input.Endpoint,
          SubscriptionArn: "PendingConfirmation",
        });
        if (faults.subscribe) throw new Error(input.Endpoint);
        return {};
      }
      assert.equal(name, "PublishCommand");
      if (faults.publish) throw new Error("Synthetic publish failure");
      messages.push(input);
      return { MessageId: `synthetic-${messages.length}` };
    },
  };
  const add = (...rows) => {
    for (const row of rows) table.set(keyOf(row), row);
  };
  const action = async (p, op) => result(await request(p, op)).status;
  return {
    first,
    second,
    people,
    table,
    topics,
    messages,
    operations,
    logs,
    registry,
    confirmed,
    faults,
    scans,
    request,
    action,
    add,
  };
}

test("existing and newly registered fictional patients opt in on Account and confirm separately", async (t) => {
  const f = setup(t);
  assert.equal(await f.action(f.first, "status"), "disabled");
  assert.equal(await f.action(f.first, "enable"), "pending");
  f.people.set(f.second.id, f.second);
  assert.equal(await f.action(f.second, "status"), "disabled");
  assert.equal(await f.action(f.second, "enable"), "pending");
  assert.notEqual(f.registry(f.first).topicArn, f.registry(f.second).topicArn);
  assert.ok(f.registry(f.first).topicArn.startsWith(topicPrefix));
  assert.equal(f.registry(f.first).recipientSha256, hash(f.first.email));
  assert.equal((await handler(schedule, context)).published, 0);
  f.confirmed(f.first);
  assert.equal(await f.action(f.first, "status"), "active");
  assert.equal(await f.action(f.second, "status"), "pending");
  assert.equal(
    f.operations.filter((name) => name === "SubscribeCommand").length,
    2,
  );
  for (const sensitive of [f.first.email, f.first.token, f.first.id])
    assert.ok(!JSON.stringify(f.registry(f.first)).includes(sensitive));
});

test("enrollment requires a valid token, current patient group, verified email and owned profile", async (t) => {
  const f = setup(t);
  assert.equal(
    (await f.request(f.first, "enable", { patientId: f.second.id })).statusCode,
    403,
  );
  assert.equal(
    (await f.request(f.first, "enable", { consent: false })).statusCode,
    400,
  );
  assert.equal(
    (await f.request(f.first, "enable", { email: f.second.email })).statusCode,
    400,
  );
  assert.equal(
    (await f.request(f.first, "enable", { topicArn: "wrong" })).statusCode,
    400,
  );
  assert.equal(
    (
      await f.request(
        f.first,
        "enable",
        {},
        { headers: { "x-dms-cognito-access-token": "bogus.jwt.token" } },
      )
    ).statusCode,
    403,
  );
  assert.equal(
    (await f.request(f.first, "enable", {}, { rawPath: "/incorrect" }))
      .statusCode,
    404,
  );
  f.first.verified = false;
  assert.equal(await f.action(f.first, "enable"), "needs-consent");
  f.first.verified = true;
  f.first.returnedSubject = f.second.subject;
  assert.equal((await f.request(f.first, "enable")).statusCode, 403);
  f.first.returnedSubject = f.first.subject;
  f.first.groups.push("ADMIN");
  assert.equal((await f.request(f.first, "enable")).statusCode, 403);
  assert.deepEqual(f.operations, []);
});

test("concurrent enrollment and ambiguous Subscribe responses do not resend a confirmation", async (t) => {
  const f = setup(t);
  f.faults.subscribe = true;
  await Promise.all([
    f.request(f.first, "enable"),
    f.request(f.first, "enable"),
  ]);
  f.faults.subscribe = false;
  assert.equal(await f.action(f.first, "enable"), "pending");
  assert.equal(
    f.operations.filter((name) => name === "CreateTopicCommand").length,
    1,
  );
  assert.equal(
    f.operations.filter((name) => name === "SubscribeCommand").length,
    1,
  );
  f.confirmed(f.first);
  assert.equal(await f.action(f.first, "status"), "active");
  assert.ok(!JSON.stringify(f.logs).includes(f.first.email));
});

test("only explicit consent retries recover an uncertain CreateTopic response", async (t) => {
  const f = setup(t);
  f.faults.create = true;
  assert.equal((await f.request(f.first, "enable")).statusCode, 503);
  const reserved = f.registry(f.first).topicArn;
  f.faults.create = false;
  assert.equal(await f.action(f.first, "status"), "pending");
  assert.equal(
    f.operations.filter((name) => name === "SubscribeCommand").length,
    0,
  );
  assert.equal(await f.action(f.first, "enable"), "pending");
  assert.equal(f.registry(f.first).topicArn, reserved);
  assert.equal(
    f.operations.filter((name) => name === "CreateTopicCommand").length,
    1,
  );
});

test("completion email shares the scheduled publication lease and stays off by default", async (t) => {
  const f = setup(t);
  t.after(() => {
    delete process.env.ENABLE_EVENT_EMAIL_WRITES;
  });
  delete process.env.ENABLE_EVENT_EMAIL_WRITES;
  await f.action(f.first, "enable");
  const topic = f.confirmed(f.first);
  f.add(report(f.first, 101));
  const event = completionEvent(f.first.id, id(101));
  assert.deepEqual(await handler(event, context), { mode: "EMAIL_DISABLED" });
  assert.equal(f.messages.length, 0);

  process.env.ENABLE_EVENT_EMAIL_WRITES = "true";
  f.operations.length = 0;
  const results = await Promise.all([
    handler(event, context),
    handler(event, context),
    handler(schedule, context),
  ]);
  assert.equal(
    results.reduce((sum, row) => sum + row.published, 0),
    1,
  );
  assert.equal((await handler(event, context)).published, 0);
  assert.equal(f.messages.length, 1);
  assert.deepEqual(f.messages[0], {
    TopicArn: topic,
    Subject: "Your DMS report is ready",
    Message:
      "Sign in to the Diabetes Management System and open My Reports to view your report.",
  });
  assert.ok(!f.operations.includes("CreateTopicCommand"));
  assert.ok(!f.operations.includes("SubscribeCommand"));
  process.env.ENABLE_SCHEDULED_EMAIL_WRITES = "false";
  f.add(report(f.first, 102));
  assert.equal(
    (await handler(completionEvent(f.first.id, id(102)), context)).published,
    1,
  );
});

test("completion email checks Ready, consent timing, ownership, subscriber and consent revision", async (t) => {
  t.mock.timers.enable({
    apis: ["Date"],
    now: Date.parse("2026-12-27T00:00:00Z"),
  });
  const f = setup(t);
  t.after(() => {
    delete process.env.ENABLE_EVENT_EMAIL_WRITES;
  });
  process.env.ENABLE_EVENT_EMAIL_WRITES = "true";
  process.env.ENABLE_SCHEDULED_EMAIL_WRITES = "false";
  const event = completionEvent(f.first.id, id(101));
  const send = async () => (await handler(event, context)).published;
  await assert.rejects(
    handler({ ...event, region: "us-west-2" }, context),
    /Invalid report completion/,
  );
  assert.equal(await send(), 0); // Missing report.
  f.add(report(f.first, 101, { fileKey: attr("wrong") }));
  assert.equal(await send(), 0);
  f.add(report(f.first, 101));
  assert.equal(await send(), 0); // No consent.
  await f.action(f.first, "enable");
  assert.equal(await send(), 0); // Pending subscription.
  const topic = f.confirmed(f.first);
  f.add(report(f.first, 101, { updatedAt: attr("2026-12-26T00:00:00.000Z") }));
  assert.equal(await send(), 0); // Consent occurred after completion.
  f.add(report(f.first, 101, { updatedAt: attr(cutoff) }));
  assert.equal(await send(), 0);
  f.add(report(f.first, 101));
  f.first.owned = false;
  assert.equal(await send(), 0);
  f.first.owned = true;
  f.first.verified = false;
  assert.equal(await send(), 0);
  f.first.verified = true;
  const subscriptions = f.topics.get(topic);
  subscriptions.push({ SubscriptionArn: "PendingConfirmation" });
  assert.equal(await send(), 0);
  subscriptions.pop();
  const originalEndpoint = subscriptions[0].Endpoint;
  subscriptions[0].Endpoint = "wrong-fictional@example.test";
  assert.equal(await send(), 0);
  subscriptions[0].Endpoint = originalEndpoint;
  f.faults.reviseBeforeFinalRead = true;
  assert.equal(await send(), 0);
  assert.equal(f.faults.reviseBeforeFinalRead, false);
  assert.equal(f.messages.length, 0);
});

test("scheduled sends only generic content to the matching confirmed patient", async (t) => {
  const f = setup(t);
  f.people.set(f.second.id, f.second);
  await f.action(f.first, "enable");
  await f.action(f.second, "enable");
  const topic = f.confirmed(f.first);
  f.add(
    report(f.first, 101),
    report(f.second, 102),
    report(f.first, 103, { updatedAt: attr(cutoff) }),
    report(f.first, 104, { status: attr("Processing") }),
    report(f.first, 105, { demo: { BOOL: true } }),
    report(f.first, 106, { fileKey: attr("wrong") }),
    report(patient(9), 107),
  );
  const results = await Promise.all([
    handler(schedule, context),
    handler(schedule, context),
  ]);
  assert.equal(
    results.reduce((sum, row) => sum + row.published, 0),
    1,
  );
  assert.equal((await handler(schedule, context)).published, 0);
  assert.deepEqual(f.messages, [
    {
      TopicArn: topic,
      Subject: "Your DMS report is ready",
      Message:
        "Sign in to the Diabetes Management System and open My Reports to view your report.",
    },
  ]);
  for (const value of [
    f.first.id,
    f.first.email,
    f.first.token,
    "task2/reports/",
  ])
    assert.ok(
      !JSON.stringify({ logs: f.logs, messages: f.messages }).includes(value),
    );
});

test("extra subscribers, changed verified email, and opt-out block further sends", async (t) => {
  const f = setup(t);
  await f.action(f.first, "enable");
  const oldTopic = f.confirmed(f.first);
  f.add(report(f.first, 101));
  f.topics.get(oldTopic).push({ SubscriptionArn: "PendingConfirmation" });
  assert.equal((await handler(schedule, context)).published, 0);
  f.topics.get(oldTopic).pop();
  f.first.email = "new-fictional@example.test";
  assert.equal((await handler(schedule, context)).published, 0);
  assert.equal(f.registry(f.first).consent, false);
  assert.equal(await f.action(f.first, "enable"), "pending");
  assert.notEqual(f.registry(f.first).topicArn, oldTopic);
  assert.equal((await handler(schedule, context)).published, 0);
  f.confirmed(f.first);
  assert.equal(await f.action(f.first, "disable"), "disabled");
  assert.equal((await handler(schedule, context)).published, 0);
  assert.deepEqual(f.messages, []);
});

test("scheduled publishing rechecks ownership and fences consent immediately before sending", async (t) => {
  const f = setup(t);
  await f.action(f.first, "enable");
  f.confirmed(f.first);
  f.add(report(f.first, 101));
  f.first.owned = false;
  assert.equal((await handler(schedule, context)).published, 0);
  f.first.owned = true;
  f.faults.revokeBeforeFinalRead = true;
  assert.equal((await handler(schedule, context)).published, 0);
  assert.deepEqual(f.messages, []);
});

test("failed publishes recover across a bounded checkpoint and a lost marker can duplicate", async (t) => {
  const f = setup(t);
  await f.action(f.first, "enable");
  f.confirmed(f.first);
  const firstReport = report(f.first, 101);
  f.add(firstReport, report(f.first, 102));
  let checks = 0;
  f.faults.publish = true;
  await assert.rejects(
    handler(schedule, {
      ...context,
      getRemainingTimeInMillis: () => (++checks === 1 ? 42000 : 0),
    }),
    /failed at delivery/,
  );
  f.faults.publish = false;
  assert.equal((await handler(schedule, context)).published, 1);
  assert.deepEqual(f.scans, [0, 1]);
  firstReport.sns_scheduledEmailLease.N = "0";
  f.faults.marker = true;
  await assert.rejects(handler(schedule, context), /failed at delivery/);
  assert.equal(f.messages.length, 2);
  f.faults.marker = false;
  firstReport.sns_scheduledEmailLease.N = "0";
  f.faults.checkpoint = true;
  await assert.rejects(handler(schedule, context), /failed at checkpoint/);
  f.faults.checkpoint = false;
  assert.equal((await handler(schedule, context)).published, 0);
  assert.equal(f.messages.length, 3);
});

test("new flags default off and the existing demo dry-run stays write-free", async (t) => {
  const f = setup(t);
  delete process.env.ENABLE_REPORT_EMAIL_ENROLLMENT;
  delete process.env.ENABLE_SCHEDULED_EMAIL_WRITES;
  assert.equal((await f.request(f.first, "enable")).statusCode, 503);
  assert.deepEqual(await handler(schedule, context), {
    mode: "EMAIL_DISABLED",
  });
  await assert.rejects(
    handler({ ...schedule, resources: [`${rule}-bad`] }, context),
    /invalid report email schedule event/i,
  );
  assert.deepEqual(await handler({ dryRun: true }, context), {
    mode: "DRY_RUN",
    planned: 2,
    unrelated: 0,
    published: 0,
  });
  assert.deepEqual(f.operations, []);
});
