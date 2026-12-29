import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import { applicationUser } from "@/features/auth/server/session-test-setup.mjs";
import {
  findUserByCognitoSub,
  withUserSynchronization,
} from "./user-repository";

const { id, cognitoSub, fullName, timezone } = applicationUser;
const userRow = [id, cognitoSub, fullName, timezone, null];
const projection =
  '"id", "cognito_sub", "full_name", "timezone", "photo_object_key"';
const lookup = `select ${projection} from "users" where "users"."cognito_sub" = $1`;
const insertUser = `insert into "users" ("id", "cognito_sub", "full_name", "photo_object_key", "timezone", "notification_onboarding_cutover", "created_at", "updated_at") values (default, $1, $2, default, default, default, default, default) on conflict ("cognito_sub") do nothing returning ${projection}`;
const insertPatient =
  'insert into "patient_profiles" ("id", "user_id", "date_of_birth", "contact_number", "diabetes_type", "diagnosis_date", "height_cm", "weight_kg", "target_glucose_min", "target_glucose_max", "onboarding_completed_at", "created_at", "updated_at") values (default, $1, default, default, default, default, default, default, default, default, default, default, default) on conflict ("user_id") do nothing';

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
    const created = await queries.createProfile({ cognitoSub, fullName });
    assert.ok(created);
    await queries.ensurePatientProfile(created.id);
    return created;
  });
  assert.deepEqual(user, applicationUser);
  assert.deepEqual(statements(queryUsers), [
    ["begin isolation level read committed", []],
    [`${lookup} for update`, [cognitoSub]],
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
      const user = await queries.createProfile({ cognitoSub, fullName });
      assert.ok(user);
      await queries.ensurePatientProfile(user.id);
    }),
  );
  assert.deepEqual(statements(queryUsers), [
    ["begin isolation level read committed", []],
    [insertUser, [cognitoSub, fullName]],
    [insertPatient, [id]],
    ["rollback", []],
  ]);
});

test("a subject conflict leaves the existing profile untouched", async () => {
  const queryUsers = await getDriverMock();
  queryUsers.mock.mockImplementation(async () => ({ rows: [] }));
  const user = await withUserSynchronization((queries) =>
    queries.createProfile({ cognitoSub, fullName }),
  );
  assert.equal(user, undefined);
  assert.deepEqual(statements(queryUsers), [
    ["begin isolation level read committed", []],
    [insertUser, [cognitoSub, fullName]],
    ["commit", []],
  ]);
});
