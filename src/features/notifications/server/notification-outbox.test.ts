import assert from "node:assert/strict";
import { test } from "node:test";
import {
  completeNotificationOnboarding,
  onboardingCutover,
  recordAssignmentNotification,
} from "./notification-capture";
import {
  createNotificationDispatcher,
  dispatchOne,
  startNotificationDispatcher,
  wakeNotificationDispatcher,
} from "./notification-dispatcher";

const userId = "11111111-1111-4111-8111-111111111111";
const sub = "22222222-2222-4222-8222-222222222222";
const eventId = "33333333-3333-4333-8333-333333333333";
const attemptId = "44444444-4444-4444-8444-444444444444";

test("unset and false web flags prevent capture and dispatcher startup", async (t) => {
  const keys = [
    "DMS_NOTIFICATION_ONBOARDING_ENABLED",
    "DMS_NOTIFICATION_ASSIGNMENTS_ENABLED",
    "DMS_NOTIFICATION_DISPATCH_ENABLED",
    "DMS_NOTIFICATION_ONBOARDING_CUTOVER",
  ] as const;
  const previous = keys.map((key) => process.env[key]);
  t.after(() => {
    keys.forEach((key, index) => {
      const value = previous[index];
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    });
  });
  const timer = t.mock.method(globalThis, "setTimeout", () => {
    throw new Error("Disabled dispatcher scheduled work");
  });
  const cutover = new Date("2030-01-01T00:00:00.000Z");
  process.env.DMS_NOTIFICATION_ONBOARDING_CUTOVER = cutover.toISOString();
  for (const disabled of [undefined, "false"]) {
    for (const key of keys.slice(0, 3)) {
      if (disabled === undefined) delete process.env[key];
      else process.env[key] = disabled;
    }
    assert.equal(onboardingCutover("PATIENT"), undefined);
    await recordAssignmentNotification(
      {
        execute: () => {
          throw new Error("Disabled assignment wrote to the outbox");
        },
      },
      {
        id: eventId,
        patientId: userId,
        providerId: sub,
        status: "ACTIVE",
        careScope: "MEDICAL",
        assignedAt: cutover,
        revokedAt: null,
      },
      "activated",
    );
    startNotificationDispatcher();
    wakeNotificationDispatcher();
  }
  assert.equal(timer.mock.callCount(), 0);
});

test("onboarding consumes the candidate and inserts one event atomically, including after a transient failure", async (t) => {
  const { queryUsers } = await import(
    "@/features/auth/server/session-test-setup.mjs"
  );
  const keys = [
    "DMS_NOTIFICATION_ONBOARDING_ENABLED",
    "DMS_NOTIFICATION_ONBOARDING_CUTOVER",
    "DMS_NOTIFICATION_DISPATCH_ENABLED",
  ] as const;
  const previous = keys.map((key) => process.env[key]);
  const cutover = new Date("2030-01-01T00:00:00.000Z");
  process.env.DMS_NOTIFICATION_ONBOARDING_ENABLED = "true";
  process.env.DMS_NOTIFICATION_ONBOARDING_CUTOVER = cutover.toISOString();
  process.env.DMS_NOTIFICATION_DISPATCH_ENABLED = "true";
  const timer = t.mock.method(globalThis, "setTimeout", () => ({ unref() {} }));
  t.after(() => {
    keys.forEach((key, index) => {
      const value = previous[index];
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    });
    queryUsers.mock.restore();
  });
  const input = {
    userId,
    sub,
    username: "synthetic",
    name: "Synthetic Name",
    role: "PATIENT" as const,
    cutover,
    occurredAt: new Date("2030-01-01T00:15:00.000Z"),
  };
  const readAccount = async (username: string) => ({
    enabled: true,
    username,
    createdAt: new Date("2030-01-01T00:05:00.000Z"),
    subjects: [sub],
  });
  let candidate = true;
  let events = 0;
  let failOnce = true;
  queryUsers.mock.resetCalls();
  queryUsers.mock.mockImplementation(async ({ text }, params) => {
    if (failOnce) {
      failOnce = false;
      throw new Error("synthetic DB outage");
    }
    assert.match(text, /WITH candidate AS/);
    assert.match(text, /WHERE id = \$1 AND cognito_sub = \$2/);
    assert.match(text, /notification_onboarding_cutover = \$3::timestamptz/);
    assert.match(
      text,
      /FROM candidate WHERE \$7::timestamptz >= \$8::timestamptz/,
    );
    assert.match(text, /ON CONFLICT \(event_type, user_id\) DO NOTHING/);
    assert.deepEqual(params.slice(0, 5), [
      userId,
      sub,
      cutover.toISOString(),
      "PATIENT",
      "Synthetic Name",
    ]);
    if (candidate) {
      candidate = false;
      events++;
      assert.equal(
        timer.mock.callCount(),
        0,
        "No wake before the insert resolves",
      );
      return { rows: [], rowCount: 1 };
    }
    return { rows: [], rowCount: 0 };
  });
  await completeNotificationOnboarding(input, readAccount);
  assert.equal(candidate, true);
  assert.equal(
    timer.mock.callCount(),
    0,
    "Failed capture does not wake the worker",
  );
  await Promise.all([
    completeNotificationOnboarding(input, readAccount),
    completeNotificationOnboarding(input, readAccount),
  ]);
  assert.equal(queryUsers.mock.callCount(), 3);
  for (const { result } of queryUsers.mock.calls.slice(1)) await result;
  assert.equal(events, 1);
  assert.equal(
    timer.mock.callCount(),
    1,
    "Only the new durable event wakes the worker",
  );
});

test("the dispatcher drains a bounded batch, coalesces wake-ups and recovers on its timer", async (t) => {
  const previous = process.env.DMS_NOTIFICATION_DISPATCH_ENABLED;
  process.env.DMS_NOTIFICATION_DISPATCH_ENABLED = "true";
  t.after(() => {
    if (previous === undefined)
      delete process.env.DMS_NOTIFICATION_DISPATCH_ENABLED;
    else process.env.DMS_NOTIFICATION_DISPATCH_ENABLED = previous;
  });
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const first = Promise.withResolvers<void>();
  let attempts = 0;
  let queued = 10;
  let fail = false;
  const worker = createNotificationDispatcher(async () => {
    if (++attempts === 1) await first.promise;
    if (fail) throw new Error("Synthetic database outage");
    if (queued === 0) return false;
    queued--;
    return true;
  });
  const advance = async (milliseconds: number) => {
    t.mock.timers.tick(milliseconds);
    await new Promise(setImmediate);
  };

  worker.start();
  worker.wake();
  worker.wake();
  await advance(0);
  assert.equal(attempts, 1, "Immediate wake replaces the recovery timer");
  worker.wake();
  worker.wake();
  await advance(5_000);
  assert.equal(attempts, 1, "Wake-ups cannot overlap an active drain");
  first.resolve();
  await new Promise(setImmediate);
  assert.equal(attempts, 8, "Drain yields after a bounded batch");
  await advance(0);
  assert.equal(
    attempts,
    11,
    "Queued wake rechecks immediately and drains remaining events",
  );
  assert.equal(queued, 0);

  queued = 1;
  fail = true;
  await advance(4_999);
  assert.equal(attempts, 11);
  await advance(1);
  assert.equal(attempts, 12, "Recovery finds an event without a wake-up");
  fail = false;
  await advance(5_000);
  assert.equal(
    attempts,
    14,
    "Recovery retries a failed drain and stops when empty",
  );
  assert.equal(queued, 0);

  queued = 9;
  worker.wake();
  await advance(0);
  assert.equal(queued, 1);
  await advance(24);
  assert.equal(queued, 1);
  await advance(1);
  assert.equal(queued, 0, "A full batch schedules its own short continuation");
});

test("dispatch claims with skip locked, retries an ambiguous response and never records delivery", async (t) => {
  const { queryUsers } = await import(
    "@/features/auth/server/session-test-setup.mjs"
  );
  t.after(() => queryUsers.mock.restore());
  let claimed = false;
  const confirmed: unknown[][] = [];
  queryUsers.mock.mockImplementation(async ({ text }, params) => {
    if (text.includes("WITH expired AS")) return { rows: [] };
    if (text.includes("WITH due AS")) {
      assert.match(text, /FOR UPDATE SKIP LOCKED/);
      assert.match(text, /attempt_id = gen_random_uuid\(\)/);
      assert.match(text, /next_attempt_at <= now\(\) AND attempts < 8/);
      assert.match(
        text,
        /interval '4 minutes' \* power\(2, least\(attempts, 4\)\)/,
      );
      if (claimed) return { rows: [] };
      claimed = true;
      return { rows: [{ eventId, attemptId, type: "USER_FIRST_LOGIN" }] };
    }
    assert.match(text, /WHERE id = \$3 AND attempt_id = \$4/);
    assert.match(text, /AND delivered_at IS NULL AND exhausted_at IS NULL/);
    assert.doesNotMatch(text, /SET delivered_at/);
    confirmed.push(params);
    return { rows: [] };
  });
  let publications = 0;
  const reject = async () => {
    publications++;
    throw new Error("synthetic API timeout");
  };
  await Promise.all([dispatchOne(reject), dispatchOne(reject)]);
  assert.equal(publications, 1);
  assert.deepEqual(confirmed, [[false, false, eventId, attemptId]]);
  claimed = false;
  await dispatchOne(async (attempt) => {
    assert.deepEqual(attempt, {
      version: 1,
      eventId,
      attemptId,
      type: "USER_FIRST_LOGIN",
    });
  });
  assert.deepEqual(confirmed.at(-1), [true, true, eventId, attemptId]);
});
