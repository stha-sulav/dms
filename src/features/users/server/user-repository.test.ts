import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import { applicationUser } from "@/features/auth/server/session-test-setup.mjs";
import {
  findUserByCognitoSub,
  withUserSynchronization,
} from "./user-repository";

const { id, cognitoSub, fullName, timezone } = applicationUser;
const userRow = [id, cognitoSub, fullName, timezone];
const claims = { email: "patient@example.test", role: "PATIENT" } as const;
const projection = '"id", "cognito_sub", "full_name", "timezone"';
const lookup = `select ${projection} from "users" where "users"."cognito_sub" = $1`;
const insertUser = `insert into "users" ("id", "cognito_sub", "full_name", "timezone", "created_at", "updated_at") values (default, $1, $2, default, default, default) on conflict ("cognito_sub") do nothing returning ${projection}`;
const insertPatient =
  'insert into "patient_profiles" ("id", "user_id", "date_of_birth", "diabetes_type", "diagnosis_date", "height_cm", "weight_kg", "target_glucose_min", "target_glucose_max", "created_at", "updated_at") values (default, $1, default, default, default, default, default, default, default, default, default) on conflict ("user_id") do nothing';

async function getDriverMock() {
  const { queryUsers } = await import(
    "../../auth/server/session-test-setup.mjs"
  );
  return queryUsers;
}

function statements(queryUsers: Awaited<ReturnType<typeof getDriverMock>>) {
  return queryUsers.mock.calls.map(
    ({ arguments: [{ text }, params] }) =>
      [text.trim().replace(/\s+/g, " "), params] as const,
  );
}

beforeEach(async () => {
  const queryUsers = await getDriverMock();
  queryUsers.mock.restore();
  queryUsers.mock.resetCalls();
});

test("session lookup uses a parameterized Cognito subject and omits email and role", async () => {
  const queryUsers = await getDriverMock();
  queryUsers.mock.mockImplementationOnce(async () => ({ rows: [userRow] }));
  assert.deepEqual(await findUserByCognitoSub(cognitoSub), applicationUser);
  assert.deepEqual(statements(queryUsers), [[lookup, [cognitoSub]]]);
});

test("user and patient inserts preserve existing rows on conflict", async () => {
  const queryUsers = await getDriverMock();
  queryUsers.mock.mockImplementation(async ({ text }) => ({
    rows: text === insertUser ? [userRow] : [],
  }));
  const user = await withUserSynchronization(async (queries) => {
    assert.equal(await queries.lockUserByCognitoSub(cognitoSub), undefined);
    const created = await queries.createProfile(
      { cognitoSub, fullName },
      claims,
    );
    assert.ok(created);
    await queries.ensurePatientProfile(created.id);
    return created;
  });
  assert.deepEqual(user, applicationUser);
  assert.deepEqual(statements(queryUsers), [
    ["begin isolation level read committed", []],
    [`${lookup} for update`, [cognitoSub]],
    [
      "SELECT attname FROM pg_attribute WHERE attrelid = 'users'::regclass AND NOT attisdropped AND attname IN ('email', 'role', 'status')",
      [],
    ],
    [insertUser, [cognitoSub, fullName]],
    [insertPatient, [id]],
    ["commit", []],
  ]);
});

test("a failed patient profile insert rolls back the new application user", async () => {
  const queryUsers = await getDriverMock();
  queryUsers.mock.mockImplementation(async ({ text }) => {
    if (text === insertPatient)
      throw new Error("Synthetic patient profile failure");
    return { rows: text === insertUser ? [userRow] : [] };
  });
  await assert.rejects(
    withUserSynchronization(async (queries) => {
      const user = await queries.createProfile(
        { cognitoSub, fullName },
        claims,
      );
      assert.ok(user);
      await queries.ensurePatientProfile(user.id);
    }),
  );
  assert.deepEqual(statements(queryUsers), [
    ["begin isolation level read committed", []],
    [
      "SELECT attname FROM pg_attribute WHERE attrelid = 'users'::regclass AND NOT attisdropped AND attname IN ('email', 'role', 'status')",
      [],
    ],
    [insertUser, [cognitoSub, fullName]],
    [insertPatient, [id]],
    ["rollback", []],
  ]);
});

test("the legacy schema uses verified claims for required insert columns and leaves status to its default", async () => {
  const queryUsers = await getDriverMock();
  const email = "patient@example.test";
  queryUsers.mock.mockImplementation(async ({ text }) => {
    if (text.includes("FROM pg_attribute"))
      return {
        rows: ["email", "role", "status"].map((attname) => ({ attname })),
      };
    if (text.includes("INSERT INTO users")) return { rows: [applicationUser] };
    return { rows: [] };
  });
  await withUserSynchronization(async (queries) => {
    assert.deepEqual(
      await queries.createProfile(
        { cognitoSub, fullName },
        { email, role: "PATIENT" },
      ),
      applicationUser,
    );
  });
  const [, , [query, params]] = statements(queryUsers);
  assert.match(
    query,
    /INSERT INTO users \(cognito_sub, full_name, email, role\)/,
  );
  assert.match(query, /ON CONFLICT \(cognito_sub\) DO NOTHING/);
  assert.deepEqual(params, [cognitoSub, fullName, email, "PATIENT"]);
});
