import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import { applicationUser } from "@/features/auth/server/session-test-setup.mjs";
import {
  findUserByCognitoSub,
  withUserSynchronization,
} from "./user-repository";

const { id, cognitoSub, fullName, email, role, status, timezone } =
  applicationUser;
const userRow = [id, cognitoSub, fullName, email, role, status, timezone];
const projection =
  '"id", "cognito_sub", "full_name", "email", "role", "status", "timezone"';

async function getDriverMock() {
  const { queryUsers } = await import(
    "../../auth/server/session-test-setup.mjs"
  );
  return queryUsers;
}

function statements(queryUsers: Awaited<ReturnType<typeof getDriverMock>>) {
  return queryUsers.mock.calls.map(({ arguments: [{ text }, params] }) => [
    text,
    params,
  ]);
}

beforeEach(async () => {
  const queryUsers = await getDriverMock();
  queryUsers.mock.restore();
  queryUsers.mock.resetCalls();
});

test("session lookup uses the verified subject with a minimal parameterized projection", async () => {
  const queryUsers = await getDriverMock();
  queryUsers.mock.mockImplementationOnce(async () => ({ rows: [userRow] }));
  assert.deepEqual(await findUserByCognitoSub(cognitoSub), applicationUser);
  assert.deepEqual(statements(queryUsers), [
    [
      `select ${projection} from "users" where "users"."cognito_sub" = $1`,
      [cognitoSub],
    ],
  ]);
});

test("a patient insert uses PostgreSQL defaults, a fixed role and conflict handling within one transaction", async () => {
  const queryUsers = await getDriverMock();
  queryUsers.mock.mockImplementation(async ({ text }) => ({
    rows: text.startsWith("insert") ? [userRow] : [],
  }));
  const result = await withUserSynchronization(async (queries) => {
    assert.equal(await queries.lockUserByCognitoSub(cognitoSub), undefined);
    assert.equal(await queries.findEmailOwner(email), undefined);
    return queries.createPublicPatient({ cognitoSub, fullName, email });
  });
  assert.deepEqual(result, applicationUser);
  assert.deepEqual(statements(queryUsers), [
    ["begin isolation level read committed", []],
    [
      `select ${projection} from "users" where "users"."cognito_sub" = $1 for update`,
      [cognitoSub],
    ],
    [
      'select "cognito_sub" from "users" where lower("users"."email") = lower($1)',
      [email],
    ],
    [
      `insert into "users" ("id", "cognito_sub", "full_name", "email", "phone_number", "role", "status", "timezone", "created_at", "updated_at") values (default, $1, $2, $3, default, $4, default, default, default, default) on conflict do nothing returning ${projection}`,
      [cognitoSub, fullName, email, "PATIENT"],
    ],
    ["commit", []],
  ]);
});

test("the identity update only sets email and rolls back a query failure", async () => {
  const queryUsers = await getDriverMock();
  const newEmail = "changed@example.test";
  queryUsers.mock.mockImplementation(async ({ text }) => {
    if (text.startsWith("update")) {
      throw Object.assign(new Error("synthetic-unique-violation"), {
        code: "23505",
        constraint: "uq_users_email",
      });
    }
    return { rows: [] };
  });
  await assert.rejects(
    withUserSynchronization((queries) =>
      queries.updateEmail(cognitoSub, newEmail),
    ),
  );
  assert.deepEqual(statements(queryUsers), [
    ["begin isolation level read committed", []],
    [
      `update "users" set "email" = $1 where "users"."cognito_sub" = $2 returning ${projection}`,
      [newEmail, cognitoSub],
    ],
    ["rollback", []],
  ]);
});
