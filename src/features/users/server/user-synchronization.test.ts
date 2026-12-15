import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import { DrizzleQueryError } from "drizzle-orm";
import {
  applicationUser,
  createPublicPatient,
  findEmailOwner,
  lockUserByCognitoSub,
  updateEmail,
} from "@/features/auth/server/session-test-setup.mjs";
import type { AuthenticatedIdentity } from "@/server/auth/cognito-tokens";
import type { ApplicationUser } from "./user-repository";
import { synchronizeUser } from "./user-synchronization";

const identity = {
  sub: applicationUser.cognitoSub,
  email: applicationUser.email,
  emailVerified: true,
  name: "Verified Cognito Name",
} satisfies AuthenticatedIdentity;
const otherSub = "395b8f88-2837-4199-abcb-320e8e150a3a";
const changedEmail = "changed@example.test";

function queryFailure(code: string, constraint?: string) {
  return new DrizzleQueryError(
    "synthetic-private-sql",
    ["synthetic-private-parameter"],
    Object.assign(new Error("synthetic-private-db-message"), {
      code,
      constraint,
    }),
  );
}

beforeEach(() => {
  for (const fn of [
    createPublicPatient,
    findEmailOwner,
    lockUserByCognitoSub,
    updateEmail,
  ]) {
    fn.mock.restore();
    fn.mock.resetCalls();
  }
});

test("synchronization maps a new patient's verified claims and normalizes email and subject", async () => {
  lockUserByCognitoSub.mock.mockImplementationOnce(async () => undefined);
  const result = await synchronizeUser({
    ...identity,
    sub: identity.sub.toUpperCase(),
    email: "  PaTieNt@Example.TEST  ",
    name: " Verified Cognito Name ",
  });
  assert.deepEqual(createPublicPatient.mock.calls[0]?.arguments, [
    {
      cognitoSub: identity.sub,
      email: identity.email,
      fullName: identity.name,
    },
  ]);
  assert.deepEqual(result, {
    status: "active",
    user: { ...applicationUser, fullName: identity.name },
  });
});

for (const name of [undefined, "", "   "]) {
  test(`a new account requires a nonblank name (${JSON.stringify(name)})`, async () => {
    lockUserByCognitoSub.mock.mockImplementationOnce(async () => undefined);
    assert.deepEqual(await synchronizeUser({ ...identity, name }), {
      status: "invalid-identity",
    });
    assert.equal(createPublicPatient.mock.callCount(), 0);
  });
}

for (const [label, claims] of [
  ["invalid UUID", { sub: "invalid-sub" }],
  ["empty subject", { sub: "" }],
  ["empty email", { email: "" }],
  ["oversized email", { email: `${"x".repeat(244)}@example.test` }],
  ["oversized name", { name: "x".repeat(151) }],
  ["NUL in name", { name: "Synthetic\0Patient" }],
] as const) {
  test(`rejects ${label} before database access`, async () => {
    assert.deepEqual(await synchronizeUser({ ...identity, ...claims }), {
      status: "invalid-identity",
    });
    assert.equal(lockUserByCognitoSub.mock.callCount(), 0);
  });
}

test("synchronization independently rejects an unverified email", async () => {
  const unverified = { ...identity, emailVerified: false };
  // Exercise runtime validation even if an upstream caller violates the verified type.
  assert.deepEqual(
    await synchronizeUser(unverified as unknown as AuthenticatedIdentity),
    {
      status: "unverified-email",
    },
  );
  assert.equal(lockUserByCognitoSub.mock.callCount(), 0);
});

for (const role of ["PATIENT", "DOCTOR", "NUTRITIONIST", "ADMIN"] as const) {
  test(`synchronization preserves the ${role} role, application ID, profile name, and timezone`, async () => {
    const existing = { ...applicationUser, role, timezone: "Asia/Kathmandu" };
    lockUserByCognitoSub.mock.mockImplementationOnce(async () => existing);
    updateEmail.mock.mockImplementationOnce(async (_sub, email) => ({
      ...existing,
      email,
    }));
    assert.deepEqual(
      await synchronizeUser({ ...identity, email: changedEmail }),
      {
        status: "active",
        user: { ...existing, email: changedEmail },
      },
    );
    assert.deepEqual(updateEmail.mock.calls[0]?.arguments, [
      identity.sub,
      changedEmail,
    ]);
    assert.deepEqual(findEmailOwner.mock.calls[0]?.arguments, [changedEmail]);
    assert.equal(createPublicPatient.mock.callCount(), 0);
  });
}

test("repeated synchronization without a Cognito name reuses the account without writes", async () => {
  for (let login = 0; login < 2; login++) {
    assert.deepEqual(await synchronizeUser({ ...identity, name: undefined }), {
      status: "active",
      user: applicationUser,
    });
  }
  assert.equal(createPublicPatient.mock.callCount(), 0);
  assert.equal(updateEmail.mock.callCount(), 0);
  assert.equal(findEmailOwner.mock.callCount(), 0);
});

test("case-only email differences do not rewrite the existing record", async () => {
  const existing = { ...applicationUser, email: identity.email.toUpperCase() };
  lockUserByCognitoSub.mock.mockImplementationOnce(async () => existing);
  assert.deepEqual(await synchronizeUser(identity), {
    status: "active",
    user: existing,
  });
  assert.equal(updateEmail.mock.callCount(), 0);
});

test("two simultaneous first logins and a later repeat reuse the inserted user", async () => {
  let inserted: ApplicationUser | undefined;
  lockUserByCognitoSub.mock.mockImplementation(async () => inserted);
  createPublicPatient.mock.mockImplementation(async (claims) => {
    if (inserted) return undefined;
    inserted = { ...applicationUser, ...claims };
    return inserted;
  });
  const outcomes = await Promise.all([
    synchronizeUser(identity),
    synchronizeUser(identity),
  ]);
  assert.ok(inserted);
  const expected = { status: "active", user: inserted };
  assert.deepEqual(outcomes, [expected, expected]);
  assert.deepEqual(await synchronizeUser(identity), expected);
  assert.equal(createPublicPatient.mock.callCount(), 2);
  assert.equal(updateEmail.mock.callCount(), 0);
});

for (const [status, expected] of [
  ["INACTIVE", "inactive"],
  ["SUSPENDED", "suspended"],
  ["UNKNOWN", "unsupported-status"],
] as const) {
  test(`denies ${status} and avoids email writes`, async () => {
    lockUserByCognitoSub.mock.mockImplementationOnce(async () => ({
      ...applicationUser,
      status: status as ApplicationUser["status"],
    }));
    assert.deepEqual(
      await synchronizeUser({ ...identity, email: changedEmail }),
      { status: expected },
    );
    assert.equal(updateEmail.mock.callCount(), 0);
    assert.equal(findEmailOwner.mock.callCount(), 0);
  });
}

for (const [label, email] of [
  ["another identity", identity.email],
  ["case variant", identity.email.toUpperCase()],
  ["seeded account", "seeded@example.test"],
  ["privileged account", "admin@example.test"],
] as const) {
  test(`a new subject cannot claim an email belonging to ${label}`, async () => {
    lockUserByCognitoSub.mock.mockImplementationOnce(async () => undefined);
    findEmailOwner.mock.mockImplementationOnce(async (value) => {
      assert.equal(value, email.toLowerCase());
      return otherSub;
    });
    assert.deepEqual(await synchronizeUser({ ...identity, email }), {
      status: "identity-conflict",
    });
    assert.equal(createPublicPatient.mock.callCount(), 0);
    assert.equal(updateEmail.mock.callCount(), 0);
  });
}

test("an existing subject cannot switch to another user's email", async () => {
  findEmailOwner.mock.mockImplementationOnce(async () => otherSub);
  assert.deepEqual(
    await synchronizeUser({ ...identity, email: changedEmail }),
    { status: "identity-conflict" },
  );
  assert.equal(updateEmail.mock.callCount(), 0);
});

test("an email unique violation during UPDATE is returned as a safe conflict", async () => {
  updateEmail.mock.mockImplementationOnce(async () => {
    throw queryFailure("23505", "uq_users_email");
  });
  assert.deepEqual(
    await synchronizeUser({ ...identity, email: changedEmail }),
    { status: "identity-conflict" },
  );
  assert.equal(lockUserByCognitoSub.mock.callCount(), 1);
});

test("a concurrent insert conflict can resolve to the winning same-subject account", async () => {
  const winner = { ...applicationUser, role: "DOCTOR" } as const;
  lockUserByCognitoSub.mock.mockImplementationOnce(async () => undefined);
  lockUserByCognitoSub.mock.mockImplementationOnce(async () => winner, 1);
  createPublicPatient.mock.mockImplementationOnce(async () => undefined);
  assert.deepEqual(await synchronizeUser(identity), {
    status: "active",
    user: winner,
  });
  assert.equal(lockUserByCognitoSub.mock.callCount(), 2);
  assert.equal(createPublicPatient.mock.callCount(), 1);
});

test("a concurrent insert conflict can resolve to a competing email owner", async () => {
  lockUserByCognitoSub.mock.mockImplementation(async () => undefined);
  createPublicPatient.mock.mockImplementationOnce(async () => undefined);
  findEmailOwner.mock.mockImplementationOnce(async () => otherSub, 1);
  assert.deepEqual(await synchronizeUser(identity), {
    status: "identity-conflict",
  });
  assert.equal(createPublicPatient.mock.callCount(), 1);
});

test("a reported duplicate subject retries after the failed transaction", async () => {
  lockUserByCognitoSub.mock.mockImplementationOnce(async () => undefined);
  createPublicPatient.mock.mockImplementationOnce(async () => {
    throw queryFailure("23505", "users_cognito_sub_unique");
  });
  assert.deepEqual(await synchronizeUser(identity), {
    status: "active",
    user: applicationUser,
  });
  assert.equal(lockUserByCognitoSub.mock.callCount(), 2);
  assert.equal(createPublicPatient.mock.callCount(), 1);
});

test("a deadlock can be retried without changing an established account", async () => {
  lockUserByCognitoSub.mock.mockImplementationOnce(async () => {
    throw queryFailure("40P01");
  });
  assert.deepEqual(await synchronizeUser(identity), {
    status: "active",
    user: applicationUser,
  });
  assert.equal(lockUserByCognitoSub.mock.callCount(), 2);
  assert.equal(updateEmail.mock.callCount(), 0);
});

test("retryable conflicts are bounded", async () => {
  lockUserByCognitoSub.mock.mockImplementation(async () => undefined);
  createPublicPatient.mock.mockImplementation(async () => undefined);
  assert.deepEqual(await synchronizeUser(identity), {
    status: "database-unavailable",
  });
  assert.equal(createPublicPatient.mock.callCount(), 3);
});

for (const [code, status] of [
  ["08006", "database-unavailable"],
  ["XX000", "database-error"],
] as const) {
  test(`returns a typed ${status} without exposing query details`, async () => {
    lockUserByCognitoSub.mock.mockImplementationOnce(async () => {
      throw queryFailure(code);
    });
    assert.deepEqual(await synchronizeUser(identity), { status });
  });
}
