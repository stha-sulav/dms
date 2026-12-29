import assert from "node:assert/strict";
import { generateKeyPairSync } from "node:crypto";
import { test } from "node:test";
import {
  createHandler,
  deliverEvent,
} from "./dms-in-app-notification-handler/index.mjs";
import { useCognitoRecipients } from "./dms-in-app-notification-handler/recipients.mjs";
import { createPublisher } from "./dms-in-app-notification-publisher/index.mjs";
import { signAssertion } from "./task2-shared/assertions.mjs";
import {
  notificationAudience,
  parseNotificationEnvelope,
} from "./task2-shared/notification-events.mjs";

const eventId = "11111111-1111-4111-8111-111111111111";
const attemptId = "22222222-2222-4222-8222-222222222222";
const patient = "33333333-3333-4333-8333-333333333333";
const professional = "44444444-4444-4444-8444-444444444444";
const envelope = { version: 1, type: "USER_FIRST_LOGIN", eventId, attemptId };
const account = "123456789012";
const topic = `arn:aws:sns:us-east-1:${account}:dms-in-app-notification-events`;
const { privateKey, publicKey } = generateKeyPairSync("ed25519");
const env = {
  DMS_NOTIFICATION_PUBLISHER_ENABLED: "true",
  DMS_NOTIFICATION_HANDLER_ENABLED: "true",
  DMS_NOTIFICATION_ACCOUNT_ID: account,
  DMS_NOTIFICATION_TOPIC_ARN: topic,
  DMS_NOTIFICATION_API_ID: "synthetic",
  TASK2_ASSERTION_PUBLIC_KEYS: JSON.stringify({
    test: publicKey.export({ type: "spki", format: "pem" }),
  }),
};

function request(body = JSON.stringify(envelope), assertion = {}) {
  return {
    version: "2.0",
    routeKey: "POST /notification-events",
    rawPath: "/notification-events",
    rawQueryString: "",
    isBase64Encoded: false,
    requestContext: {
      apiId: env.DMS_NOTIFICATION_API_ID,
      accountId: account,
      stage: "$default",
      http: { method: "POST" },
      authorizer: {
        iam: {
          userArn: `arn:aws:sts::${account}:assumed-role/LabRole/synthetic-web`,
        },
      },
    },
    headers: {
      "x-dms-assertion": signAssertion({
        privateKey: privateKey.export({ type: "pkcs8", format: "der" }),
        kid: "test",
        audience: notificationAudience,
        path: "/notification-events",
        owner: eventId,
        body,
        ...assertion,
      }),
    },
    body,
  };
}

test("unset and false processing flags bypass SNS, PostgreSQL and Cognito", async () => {
  const input = {
    Records: [
      {
        EventSource: "aws:sns",
        Sns: {
          Type: "Notification",
          TopicArn: topic,
          Message: JSON.stringify(envelope),
        },
      },
    ],
  };
  for (const disabled of [undefined, "false"]) {
    const publish = createPublisher(
      { ...env, DMS_NOTIFICATION_PUBLISHER_ENABLED: disabled },
      assert.fail,
    );
    const response = await publish(request());
    assert.equal(response.statusCode, 503);
    assert.deepEqual(JSON.parse(response.body), { status: "disabled" });

    const handle = createHandler(
      { ...env, DMS_NOTIFICATION_HANDLER_ENABLED: disabled },
      assert.fail,
    );
    assert.deepEqual(await handle(input), { status: "disabled" });
  }
});

test("publisher checks route, role, version, exact assertion body and audience before SNS", async () => {
  const messages = [];
  const publish = createPublisher(env, async (message) =>
    messages.push(message),
  );
  assert.equal(
    (await publish({ ...request(), routeKey: "POST /reports" })).statusCode,
    404,
  );
  const unsigned = request();
  delete unsigned.requestContext.authorizer;
  assert.equal((await publish(unsigned)).statusCode, 403);
  assert.equal(
    (await publish(request(JSON.stringify({ ...envelope, version: 2 }))))
      .statusCode,
    400,
  );
  assert.equal(
    (await publish(request(undefined, { audience: "photo-operations" })))
      .statusCode,
    403,
  );
  assert.equal((await publish(request(undefined, { now: 0 }))).statusCode, 403);
  assert.equal(
    (await publish({ ...request(), body: ` ${request().body}` })).statusCode,
    403,
  );
  assert.equal((await publish(request())).statusCode, 202);
  assert.deepEqual(messages, [
    {
      TopicArn: topic,
      Message: JSON.stringify(envelope),
      MessageAttributes: {
        version: { DataType: "Number", StringValue: "1" },
        type: { DataType: "String", StringValue: envelope.type },
      },
    },
  ]);
  assert.equal(
    parseNotificationEnvelope(JSON.stringify({ ...envelope, name: "Fixture" })),
    null,
  );
});

test("a failed or ambiguous SNS publish remains retryable", async () => {
  let attempts = 0;
  const publish = createPublisher(env, async () => {
    if (++attempts === 1) throw new Error("synthetic failure");
  });
  assert.equal((await publish(request())).statusCode, 503);
  assert.equal((await publish(request())).statusCode, 202);
});

test("SNS handler rejects report topics and malformed records without database or Cognito access", async () => {
  const handler = createHandler(env, assert.fail);
  const record = {
    EventSource: "aws:sns",
    Sns: { Type: "Notification", TopicArn: topic, Message: "bad" },
  };
  assert.deepEqual(await handler({ Records: [record] }), { status: "ignored" });
  assert.deepEqual(
    await handler({
      Records: [
        {
          ...record,
          Sns: {
            ...record.Sns,
            TopicArn: `arn:aws:sns:us-east-1:${account}:dms-report-inbox`,
            Message: JSON.stringify(envelope),
          },
        },
      ],
    }),
    { status: "ignored" },
  );
});

function fakeDelivery({
  event = envelope,
  assignment,
  failUpdate = false,
  changeAttempt = false,
} = {}) {
  const state = {
    delivered: false,
    failUpdate,
    changeAttempt,
    changeRoster: false,
    inserts: [],
    notices: [],
    scopes: [],
  };
  const calls = [];
  const db = {
    async query(sql, values) {
      calls.push(sql.trim());
      if (sql === "BEGIN") return {};
      if (sql === "ROLLBACK") {
        state.inserts = [];
        return {};
      }
      if (sql === "COMMIT") {
        if (state.inserts.length) state.delivered = true;
        state.notices.push(...state.inserts);
        state.inserts = [];
        return {};
      }
      if (sql.includes("FROM public.notification_outbox")) {
        if (
          state.delivered ||
          values[2] !== event.attemptId ||
          values[0] !== event.eventId ||
          values[1] !== event.type ||
          (state.changeAttempt && sql.endsWith("FOR UPDATE"))
        )
          return { rows: [] };
        return {
          rows: [
            {
              id: event.eventId,
              event_type: event.type,
              onboarding_role: "PATIENT",
              onboarding_name: "Synthetic Patient",
              occurred_at: "2030-01-01T00:00:00.000Z",
              assignment_id: assignment ? eventId : null,
            },
          ],
        };
      }
      if (sql.includes("FROM public.care_assignments"))
        return { rows: [assignment] };
      if (sql.includes("FROM public.users") && sql.includes("ORDER BY id")) {
        const first = { id: eventId, sub: patient };
        return {
          rows:
            state.changeRoster && calls.includes("BEGIN")
              ? [first]
              : [first, { id: attemptId, sub: professional }],
        };
      }
      if (sql.includes("INSERT INTO public.notifications")) {
        assert.match(sql, /ON CONFLICT \(deduplication_key\) DO NOTHING/);
        state.inserts.push(...values[5]);
        return {
          rows: [{ matched: values[5].length, inserted: values[5].length }],
        };
      }
      if (sql.includes("SET delivered_at")) {
        if (state.failUpdate) throw new Error("synthetic write failure");
        return {};
      }
      assert.fail("Unexpected query");
    },
  };
  const recipients = {
    admin: async () => true,
    async careParty(sub, role) {
      state.scopes.push(role);
      return sub === patient || sub === professional;
    },
  };
  return { db, recipients, state, calls };
}

test("receipt commits all recipients together and suppresses duplicate or stale deliveries", async () => {
  const { db, recipients, state, calls } = fakeDelivery({ failUpdate: true });
  await assert.rejects(
    deliverEvent(db, recipients, envelope),
    /transaction failed/,
  );
  assert.equal(calls.at(-1), "ROLLBACK");
  assert.deepEqual(state.notices, []);
  state.failUpdate = false;
  state.changeAttempt = true;
  assert.deepEqual(await deliverEvent(db, recipients, envelope), {
    status: "ignored",
  });
  state.changeAttempt = false;
  assert.deepEqual(await deliverEvent(db, recipients, envelope), {
    status: "delivered",
    inserted: 2,
  });
  assert.deepEqual(await deliverEvent(db, recipients, envelope), {
    status: "ignored",
  });
  assert.deepEqual(state.notices, [patient, professional]);
});

test("an unresolved linked account or changed roster leaves onboarding retryable", async () => {
  const first = fakeDelivery();
  first.recipients.admin = async (sub) => {
    if (sub === professional) throw new Error("Temporary Cognito failure");
    return true;
  };
  await assert.rejects(deliverEvent(first.db, first.recipients, envelope));
  assert.deepEqual(first.state.notices, []);
  assert.ok(!first.calls.includes("BEGIN"));

  const second = fakeDelivery();
  second.state.changeRoster = true;
  await assert.rejects(deliverEvent(second.db, second.recipients, envelope));
  assert.equal(second.calls.at(-1), "ROLLBACK");
  assert.equal(second.state.delivered, false);
});

for (const [role, scope] of [
  ["DOCTOR", "MEDICAL"],
  ["NUTRITIONIST", "NUTRITION"],
]) {
  test(`${role} activation and revocation remain valid out of order for both recipients`, async () => {
    for (const suffix of ["ASSIGNED", "ASSIGNMENT_REVOKED"]) {
      const event = { ...envelope, type: `PATIENT_${role}_${suffix}` };
      const { db, recipients, state } = fakeDelivery({
        event,
        assignment: {
          status: "REVOKED",
          care_scope: scope,
          patient_id: eventId,
          provider_id: attemptId,
          patient_sub: patient,
          provider_sub: professional,
        },
      });
      assert.deepEqual(await deliverEvent(db, recipients, event), {
        status: "delivered",
        inserted: 2,
      });
      assert.deepEqual(state.scopes, ["PATIENT", role]);
    }
  });
}

test("admin lookup uses the linked subject directly and paginates current groups", async () => {
  class AdminGetUserCommand {
    constructor(input) {
      this.input = input;
    }
  }
  class AdminListGroupsForUserCommand {
    constructor(input) {
      this.input = input;
    }
  }
  const attributes = (sub) => [
    { Name: "sub", Value: sub },
    { Name: "email_verified", Value: "true" },
  ];
  const recipients = useCognitoRecipients(
    async (command) => {
      const { Username, NextToken } = command.input;
      if (command instanceof AdminGetUserCommand) {
        assert.ok(
          [patient, professional, attemptId, eventId].includes(Username),
        );
        if (Username === attemptId)
          throw Object.assign(new Error(), { name: "UserNotFoundException" });
        return {
          Username:
            Username === patient ? "canonical-first" : "canonical-second",
          Enabled: true,
          UserStatus: "CONFIRMED",
          UserAttributes: attributes(Username === eventId ? patient : Username),
        };
      }
      assert.ok(command instanceof AdminListGroupsForUserCommand);
      assert.ok(["canonical-first", "canonical-second"].includes(Username));
      if (NextToken) return { Groups: [{ GroupName: "DOCTOR" }] };
      return {
        Groups: [{ GroupName: "ADMIN" }],
        ...(Username === "canonical-second" && { NextToken: "other-role" }),
      };
    },
    { AdminGetUserCommand, AdminListGroupsForUserCommand },
    "synthetic",
  );
  assert.equal(await recipients.admin(patient), true);
  assert.equal(await recipients.admin(professional), false);
  await assert.rejects(recipients.admin(attemptId), {
    name: "UserNotFoundException",
  });
  await assert.rejects(
    recipients.admin(eventId),
    /unconfirmed cognito account binding/i,
  );
});
