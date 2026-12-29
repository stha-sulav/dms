import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import {
  activatePendingAssignment,
  findCurrentAssignment,
  insertPendingAssignment,
  revokeCurrentAssignment,
} from "./assignment-repository";

const parties = {
  patientProfileId: "f0c64858-0a7b-4fd5-962f-19c23437b014",
  patient: {
    userId: "bd9a772f-71ef-4f1c-b358-575955c6b35c",
    subject: "68670c47-ff19-4d17-aac3-6c13ee217c2d",
  },
  provider: {
    userId: "06314c69-ba78-4eac-a614-d46a679d0fa6",
    subject: "b2139525-1aaf-4bcd-9f43-582e9525da3b",
  },
};
const id = "83ad194e-9b00-4f5b-94cb-2cf1c5f340fd";
const assignedAt = "2026-12-15T01:00:00Z";
const revokedAt = "2026-12-16T01:00:00Z";

function row(
  status = "PENDING",
  scope = "MEDICAL",
  revoked: string | null = null,
) {
  return [
    id,
    parties.patientProfileId,
    parties.provider.userId,
    status,
    scope,
    assignedAt,
    revoked,
  ];
}

function transactionCommand(text: string) {
  return /^(begin|commit|rollback)$/.test(text);
}

let queryUsers: typeof import("@/features/auth/server/session-test-setup.mjs").queryUsers;

beforeEach(async () => {
  ({ queryUsers } = await import(
    "@/features/auth/server/session-test-setup.mjs"
  ));
  queryUsers.mock.restore();
  queryUsers.mock.resetCalls();
});

for (const scope of ["MEDICAL", "NUTRITION"] as const) {
  test(`pending ${scope} insert locks the bound local identities and uses database timestamps`, async () => {
    queryUsers.mock.mockImplementation(async ({ text }, params) => {
      if (transactionCommand(text)) return { rows: [] };
      if (text.endsWith("for share")) {
        assert.deepEqual(params, [
          parties.provider.userId,
          parties.patientProfileId,
          parties.patient.userId,
          parties.patient.subject,
          parties.provider.subject,
        ]);
        assert.match(
          text,
          /"patient_profiles"\."user_id" <> "assignment_provider"\."id"/,
        );
        return { rows: [[parties.patientProfileId]] };
      }
      assert.match(
        text,
        /values \(default, \$1, \$2, \$3, \$4, default, default\)/,
      );
      assert.deepEqual(params, [
        parties.patientProfileId,
        parties.provider.userId,
        "PENDING",
        scope,
      ]);
      return { rows: [row("PENDING", scope)] };
    });
    const result = await insertPendingAssignment(parties, scope);
    assert.equal(result.status, "success");
    if (result.status !== "success") return;
    assert.equal(result.assignment.careScope, scope);
    assert.equal(
      result.assignment.assignedAt.toISOString(),
      new Date(assignedAt).toISOString(),
    );
    assert.equal(result.assignment.revokedAt, null);
  });
}

test("missing, changed or self-bound local parties cannot reach insert", async () => {
  queryUsers.mock.mockImplementation(async ({ text }) => {
    assert.doesNotMatch(text, /^insert/);
    return { rows: [] };
  });
  assert.deepEqual(await insertPendingAssignment(parties, "MEDICAL"), {
    status: "stale",
  });
  assert.deepEqual(
    await insertPendingAssignment(
      { ...parties, provider: parties.patient },
      "MEDICAL",
    ),
    { status: "stale" },
  );
});

test("a mocked concurrent insertion accepts exactly one and translates the named partial unique index", async () => {
  let inserts = 0;
  queryUsers.mock.mockImplementation(async ({ text }) => {
    if (transactionCommand(text)) return { rows: [] };
    if (text.endsWith("for share"))
      return { rows: [[parties.patientProfileId]] };
    assert.match(text, /^insert into "care_assignments"/);
    if (++inserts === 2) {
      throw Object.assign(new Error("fixture DB detail"), {
        code: "23505",
        constraint: "uq_care_current_assignment",
      });
    }
    return { rows: [row()] };
  });
  const results = await Promise.all([
    insertPendingAssignment(parties, "MEDICAL"),
    insertPendingAssignment(parties, "MEDICAL"),
  ]);
  assert.deepEqual(results.map(({ status }) => status).sort(), [
    "conflict",
    "success",
  ]);
});

test("the current-pair query includes both pending and active rows", async () => {
  queryUsers.mock.mockImplementation(async ({ text }, params) => {
    assert.match(text, /"status" in \(\$3, \$4\)/);
    assert.deepEqual(params, [
      parties.patientProfileId,
      parties.provider.userId,
      "PENDING",
      "ACTIVE",
      1,
    ]);
    return { rows: [row("ACTIVE")] };
  });
  assert.equal(
    (
      await findCurrentAssignment(
        parties.patientProfileId,
        parties.provider.userId,
      )
    )?.status,
    "ACTIVE",
  );
});

test("activation enforces pending state, matching scope, matching parties, and no revocation", async () => {
  let updates = 0;
  queryUsers.mock.mockImplementation(async ({ text }, params) => {
    if (transactionCommand(text)) return { rows: [] };
    if (text.endsWith("for share"))
      return { rows: [[parties.patientProfileId]] };
    assert.match(text, /set "status" = \$1 where /);
    assert.match(text, /"revoked_at" is null/);
    assert.deepEqual(params, [
      "ACTIVE",
      id,
      parties.patientProfileId,
      parties.provider.userId,
      "MEDICAL",
      "PENDING",
    ]);
    return { rows: ++updates === 1 ? [row("ACTIVE")] : [] };
  });
  assert.equal(
    (await activatePendingAssignment(id, parties, "MEDICAL")).status,
    "success",
  );
  assert.deepEqual(await activatePendingAssignment(id, parties, "MEDICAL"), {
    status: "stale",
  });
});

for (const status of ["PENDING", "ACTIVE"] as const) {
  test(`revocation of ${status} uses a database timestamp and an idempotent repeat preserves it`, async () => {
    let updates = 0;
    queryUsers.mock.mockImplementation(async ({ text }, params) => {
      if (transactionCommand(text)) return { rows: [] };
      if (text.startsWith("update")) {
        assert.doesNotMatch(
          text.split(" where ")[0] ?? "",
          /"care_scope"\s*=|"patient_id"\s*=|"provider_id"\s*=|"assigned_at"\s*=/,
        );
        assert.match(
          text,
          /"revoked_at" = greatest\(clock_timestamp\(\), "care_assignments"\."assigned_at"\)/,
        );
        assert.deepEqual(params, ["REVOKED", id, status]);
        return {
          rows: ++updates === 1 ? [row("REVOKED", "MEDICAL", revokedAt)] : [],
        };
      }
      assert.match(text, /^select/);
      return { rows: [row("REVOKED", "MEDICAL", revokedAt)] };
    });
    const first = await revokeCurrentAssignment(id, status);
    const again = await revokeCurrentAssignment(id, status);
    assert.equal(first.status, "success");
    assert.equal(again.status, "already-revoked");
    if (first.status !== "success" || again.status !== "already-revoked")
      return;
    assert.deepEqual(again.assignment, first.assignment);
    assert.equal(
      again.assignment.revokedAt?.toISOString(),
      new Date(revokedAt).toISOString(),
    );
  });
}

test("revocation loses safely to an opposing status update", async () => {
  queryUsers.mock.mockImplementation(async ({ text }) => ({
    rows: text.startsWith("select") ? [row("ACTIVE")] : [],
  }));
  assert.deepEqual(await revokeCurrentAssignment(id, "PENDING"), {
    status: "stale",
  });
});

test("active assignment events are recorded inside the mutation and roll back on enqueue failure", async (t) => {
  const previous = process.env.DMS_NOTIFICATION_ASSIGNMENTS_ENABLED;
  process.env.DMS_NOTIFICATION_ASSIGNMENTS_ENABLED = "true";
  t.after(() => {
    if (previous === undefined)
      delete process.env.DMS_NOTIFICATION_ASSIGNMENTS_ENABLED;
    else process.env.DMS_NOTIFICATION_ASSIGNMENTS_ENABLED = previous;
  });
  const events: unknown[][] = [];
  let fail = false;
  let transaction = false;
  queryUsers.mock.mockImplementation(async ({ text }, params) => {
    if (text === "begin") transaction = true;
    if (text === "commit" || text === "rollback") transaction = false;
    if (transactionCommand(text)) return { rows: [] };
    if (text.endsWith("for share"))
      return { rows: [[parties.patientProfileId]] };
    if (text.trimStart().startsWith("INSERT INTO public.notification_outbox")) {
      assert.equal(transaction, true);
      assert.match(
        text,
        /ON CONFLICT \(event_type, assignment_id\) DO NOTHING/,
      );
      if (fail)
        throw Object.assign(new Error("outbox constraint"), { code: "23514" });
      events.push(params);
      return { rows: [] };
    }
    if (text.startsWith("update"))
      return {
        rows: [
          params[0] === "ACTIVE"
            ? row("ACTIVE")
            : row("REVOKED", "MEDICAL", revokedAt),
        ],
      };
    assert.fail("Unexpected database query");
  });
  assert.equal(
    (await activatePendingAssignment(id, parties, "MEDICAL")).status,
    "success",
  );
  assert.equal(
    (await revokeCurrentAssignment(id, "PENDING")).status,
    "success",
  );
  assert.equal((await revokeCurrentAssignment(id, "ACTIVE")).status, "success");
  assert.deepEqual(events, [
    ["PATIENT_DOCTOR_ASSIGNED", id],
    ["PATIENT_DOCTOR_ASSIGNMENT_REVOKED", id],
  ]);
  fail = true;
  assert.equal(
    (await activatePendingAssignment(id, parties, "MEDICAL")).status,
    "unavailable",
  );
  assert.equal(queryUsers.mock.calls.at(-1)?.arguments[0].text, "rollback");
  assert.equal(transaction, false);
});

test("known pre-write failure is unavailable and loss of commit confirmation is unconfirmed", async () => {
  let commitAttempt = false;
  queryUsers.mock.mockImplementationOnce(async () => {
    throw new Error("offline");
  });
  assert.deepEqual(await insertPendingAssignment(parties, "MEDICAL"), {
    status: "unavailable",
  });
  queryUsers.mock.mockImplementation(async ({ text }) => {
    if (text === "begin" || text === "rollback") return { rows: [] };
    if (text === "commit") {
      commitAttempt = true;
      throw Object.assign(new Error("lost response"), { code: "ECONNRESET" });
    }
    return {
      rows: text.endsWith("for share") ? [[parties.patientProfileId]] : [row()],
    };
  });
  assert.deepEqual(await insertPendingAssignment(parties, "MEDICAL"), {
    status: "unconfirmed",
  });
  assert.equal(commitAttempt, true);
});

test("assignment activation and revocation wake only after a committed outbox insert", async (t) => {
  const flagNames = [
    "DMS_NOTIFICATION_ASSIGNMENTS_ENABLED",
    "DMS_NOTIFICATION_DISPATCH_ENABLED",
  ] as const;
  for (const name of flagNames) {
    const previous = process.env[name];
    process.env[name] = "true";
    t.after(() => {
      if (previous === undefined) delete process.env[name];
      else process.env[name] = previous;
    });
  }
  const wake = t.mock.method(globalThis, "setTimeout", () => ({ unref() {} }));
  let commit = Promise.withResolvers<void>();
  let reachedCommit = Promise.withResolvers<void>();
  let inserted = true;
  queryUsers.mock.mockImplementation(async ({ text }, params) => {
    if (text === "commit") {
      reachedCommit.resolve();
      await commit.promise;
      return { rows: [] };
    }
    if (transactionCommand(text)) return { rows: [] };
    if (text.endsWith("for share"))
      return { rows: [[parties.patientProfileId]] };
    if (text.includes("INSERT INTO public.notification_outbox"))
      return { rows: [], rowCount: Number(inserted) };
    return { rows: [row(params[0] as string)] };
  });

  for (const mutate of [
    () => activatePendingAssignment(id, parties, "MEDICAL"),
    () => revokeCurrentAssignment(id, "ACTIVE"),
  ]) {
    const result = mutate();
    await reachedCommit.promise;
    const previousWakes = wake.mock.callCount();
    commit.resolve();
    assert.equal((await result).status, "success");
    assert.equal(wake.mock.callCount(), previousWakes + 1);
    assert.equal(wake.mock.calls.at(-1)?.arguments[1], 0);
    // Run the fake timer with dispatch disabled to reset the shared worker.
    process.env.DMS_NOTIFICATION_DISPATCH_ENABLED = "false";
    const callback = wake.mock.calls.at(-1)?.arguments[0];
    assert.equal(typeof callback, "function");
    if (typeof callback === "function") callback();
    process.env.DMS_NOTIFICATION_DISPATCH_ENABLED = "true";
    commit = Promise.withResolvers<void>();
    reachedCommit = Promise.withResolvers<void>();
  }
  assert.equal(wake.mock.callCount(), 2);

  const rolledBack = activatePendingAssignment(id, parties, "MEDICAL");
  await reachedCommit.promise;
  commit.reject(
    Object.assign(new Error("Synthetic rollback"), { code: "40001" }),
  );
  assert.equal((await rolledBack).status, "unavailable");
  assert.equal(queryUsers.mock.calls.at(-1)?.arguments[0].text, "rollback");
  assert.equal(wake.mock.callCount(), 2);

  inserted = false;
  commit = Promise.withResolvers<void>();
  commit.resolve();
  assert.equal((await revokeCurrentAssignment(id, "ACTIVE")).status, "success");
  assert.equal(
    wake.mock.callCount(),
    2,
    "A duplicate insert does not wake the worker",
  );
});
