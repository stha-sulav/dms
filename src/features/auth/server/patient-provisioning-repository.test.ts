import assert from "node:assert/strict";
import { test } from "node:test";
import { DatabaseError } from "pg";
import { withPatientProvisioning } from "./patient-provisioning-repository";
import { applicationUser, config } from "./session-test-setup.mjs";

const { userPoolId } = config;
const sub = applicationUser.cognitoSub;

test("completion uses one database transaction and a lock scoped to the pool and subject", async () => {
  const { queryUsers } = await import("./session-test-setup.mjs");
  queryUsers.mock.resetCalls();
  queryUsers.mock.mockImplementation(async ({ text }) => ({
    rows: text.includes("AS completed")
      ? [{ completed: false, hasProfile: false }]
      : [],
  }));
  try {
    const result = await withPatientProvisioning(
      userPoolId,
      sub,
      async (state, complete) => {
        assert.deepEqual(state, { completed: false, hasProfile: false });
        await complete();
        return "ready";
      },
    );
    assert.equal(result, "ready");
    const queries = queryUsers.mock.calls.map(
      ({ arguments: [{ text }, params] }) => ({ text, params }),
    );
    assert.match(queries[0].text, /^begin$/i);
    assert.match(queries[2].text, /pg_advisory_xact_lock/);
    assert.deepEqual(queries[2].params, [
      JSON.stringify(["public-patient-provisioning", userPoolId, sub]),
    ]);
    assert.match(queries[3].text, /AS "hasProfile"/);
    assert.deepEqual(queries[3].params, [userPoolId, sub, sub]);
    assert.match(
      queries[4].text,
      /INSERT INTO public.public_patient_provisioning/,
    );
    assert.deepEqual(queries[4].params, [userPoolId, sub]);
    assert.match(queries[5].text, /^commit$/i);
  } finally {
    queryUsers.mock.restore();
  }
});

test("an advisory lock failure rolls back and logs only the stage and SQLSTATE", async (t) => {
  const warn = t.mock.method(console, "warn", () => {});
  const { queryUsers } = await import("./session-test-setup.mjs");
  queryUsers.mock.resetCalls();
  queryUsers.mock.mockImplementation(async ({ text }) => {
    if (text.includes("pg_advisory_xact_lock")) {
      const error = new DatabaseError(
        "synthetic-private-database-detail",
        0,
        "error",
      );
      error.code = "55P03";
      throw error;
    }
    return { rows: [] };
  });
  try {
    const run = t.mock.fn(async () => "ready");
    await assert.rejects(withPatientProvisioning(userPoolId, sub, run));
    assert.equal(run.mock.callCount(), 0);
    assert.match(
      queryUsers.mock.calls.at(-1)?.arguments[0].text ?? "",
      /^rollback$/i,
    );
    assert.deepEqual(
      warn.mock.calls.map(({ arguments: args }) => args),
      [
        [
          "Public patient provisioning",
          { stage: "database-advisory-lock", code: "55P03" },
        ],
      ],
    );
  } finally {
    queryUsers.mock.restore();
  }
});
