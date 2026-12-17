import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import { DrizzleQueryError } from "drizzle-orm";
import {
  applicationUser,
  createProfile,
  ensurePatientProfile,
  lockUserByCognitoSub,
} from "@/features/auth/server/session-test-setup.mjs";
import type { AuthenticatedIdentity } from "@/server/auth/cognito-tokens";
import { synchronizeUser } from "./user-synchronization";

const identity = {
  sub: applicationUser.cognitoSub,
  email: "patient@example.test",
  emailVerified: true,
  name: "Verified Cognito Name",
} satisfies AuthenticatedIdentity;

function queryFailure(code: string) {
  return new DrizzleQueryError(
    "synthetic-private-sql",
    ["synthetic-private-parameter"],
    Object.assign(new Error("synthetic-private-db-message"), { code }),
  );
}

beforeEach(() => {
  for (const fn of [
    createProfile,
    ensurePatientProfile,
    lockUserByCognitoSub,
  ]) {
    fn.mock.restore();
    fn.mock.resetCalls();
  }
});

test("first login creates an application user by subject and provisions the patient by internal ID", async () => {
  lockUserByCognitoSub.mock.mockImplementationOnce(async () => undefined);
  const result = await synchronizeUser(
    {
      ...identity,
      sub: identity.sub.toUpperCase(),
      name: " Verified Cognito Name ",
    },
    "PATIENT",
  );
  assert.deepEqual(createProfile.mock.calls[0]?.arguments, [
    {
      cognitoSub: identity.sub,
      fullName: identity.name,
    },
  ]);
  assert.deepEqual(ensurePatientProfile.mock.calls[0]?.arguments, [
    applicationUser.id,
  ]);
  assert.deepEqual(result, {
    status: "found",
    user: { ...applicationUser, fullName: identity.name },
  });
});

for (const name of [undefined, "   ", "x".repeat(151), "Synthetic\0Patient"]) {
  test(`a new account requires a valid display name (${JSON.stringify(name)})`, async () => {
    lockUserByCognitoSub.mock.mockImplementationOnce(async () => undefined);
    assert.deepEqual(await synchronizeUser({ ...identity, name }, "PATIENT"), {
      status: "invalid-identity",
    });
    assert.equal(createProfile.mock.callCount(), 0);
    assert.equal(ensurePatientProfile.mock.callCount(), 0);
  });
}

for (const [label, claims] of [
  ["invalid subject", { sub: "invalid-sub" }],
  ["invalid email", { email: "" }],
] as const) {
  test(`rejects ${label} before database access`, async () => {
    assert.deepEqual(
      await synchronizeUser({ ...identity, ...claims }, "PATIENT"),
      {
        status: "invalid-identity",
      },
    );
    assert.equal(lockUserByCognitoSub.mock.callCount(), 0);
  });
}

test("synchronization independently rejects an unverified email", async () => {
  const unverified = {
    ...identity,
    emailVerified: false,
  } as unknown as AuthenticatedIdentity;
  assert.deepEqual(await synchronizeUser(unverified, "PATIENT"), {
    status: "unverified-email",
  });
  assert.equal(lockUserByCognitoSub.mock.callCount(), 0);
});

test("Cognito email and name changes preserve the user's ID and application preferences", async () => {
  const existing = { ...applicationUser, timezone: "Asia/Kathmandu" };
  lockUserByCognitoSub.mock.mockImplementation(async () => existing);
  for (const email of [identity.email, "changed@example.test"]) {
    assert.deepEqual(
      await synchronizeUser(
        { ...identity, email, name: undefined },
        "PATIENT",
        "America/New_York",
      ),
      {
        status: "found",
        user: existing,
      },
    );
  }
  assert.equal(createProfile.mock.callCount(), 0);
  assert.deepEqual(
    ensurePatientProfile.mock.calls.map(({ arguments: args }) => args),
    [[existing.id], [existing.id]],
  );
});

test("first login uses a named browser zone for new accounts only", async () => {
  for (const timezone of ["Asia/Kathmandu", "+05:45", "Invalid/Zone"]) {
    lockUserByCognitoSub.mock.mockImplementationOnce(async () => undefined);
    assert.equal(
      (await synchronizeUser(identity, "DOCTOR", timezone)).status,
      "found",
    );
  }
  assert.deepEqual(
    createProfile.mock.calls.map(({ arguments: [profile] }) => profile),
    [
      {
        cognitoSub: identity.sub,
        fullName: identity.name,
        timezone: "Asia/Kathmandu",
      },
      { cognitoSub: identity.sub, fullName: identity.name },
      { cognitoSub: identity.sub, fullName: identity.name },
    ],
  );
  assert.deepEqual(
    await synchronizeUser(identity, "PATIENT", "Asia/Kathmandu"),
    {
      status: "found",
      user: applicationUser,
    },
  );
  assert.equal(createProfile.mock.callCount(), 3);
});

test("a different subject with the same email provisions a distinct user", async () => {
  const sub = "395b8f88-2837-4199-abcb-320e8e150a3a";
  const newUser = {
    ...applicationUser,
    id: "5fe5d407-14fa-4111-a974-e1b1cca07a61",
    cognitoSub: sub,
  };
  createProfile.mock.mockImplementationOnce(async () => newUser);
  assert.deepEqual(await synchronizeUser({ ...identity, sub }, "PATIENT"), {
    status: "found",
    user: newUser,
  });
  assert.deepEqual(ensurePatientProfile.mock.calls[0]?.arguments, [newUser.id]);
});

for (const role of ["DOCTOR", "NUTRITIONIST", "ADMIN"] as const) {
  test(`the ${role} role does not provision a patient profile`, async () => {
    assert.deepEqual(await synchronizeUser(identity, role), {
      status: "found",
      user: applicationUser,
    });
    assert.equal(ensurePatientProfile.mock.callCount(), 0);
  });
}

test("a patient profile write failure blocks synchronization", async () => {
  ensurePatientProfile.mock.mockImplementationOnce(async () => {
    throw queryFailure("08006");
  });
  assert.deepEqual(await synchronizeUser(identity, "PATIENT"), {
    status: "database-unavailable",
  });
});

test("concurrent first logins resolve the same winning user and patient owner", async () => {
  let inserted: typeof applicationUser | undefined;
  lockUserByCognitoSub.mock.mockImplementation(async () => inserted);
  createProfile.mock.mockImplementation(async (claims) => {
    if (inserted) return undefined;
    inserted = { ...applicationUser, ...claims };
    return inserted;
  });
  const login = () => synchronizeUser(identity, "PATIENT");
  const outcomes = await Promise.all([login(), login()]);
  assert.ok(inserted);
  const expected = { status: "found", user: inserted };
  assert.deepEqual(outcomes, [expected, expected]);
  assert.deepEqual(await login(), expected);
  assert.equal(createProfile.mock.callCount(), 2);
  assert.deepEqual(
    ensurePatientProfile.mock.calls.map(({ arguments: args }) => args),
    [[inserted.id], [inserted.id], [inserted.id]],
  );
});

test("a deadlock retries without changing an established account", async () => {
  lockUserByCognitoSub.mock.mockImplementationOnce(async () => {
    throw queryFailure("40P01");
  });
  assert.deepEqual(await synchronizeUser(identity, "PATIENT"), {
    status: "found",
    user: applicationUser,
  });
  assert.equal(lockUserByCognitoSub.mock.callCount(), 2);
  assert.equal(createProfile.mock.callCount(), 0);
});

test("retryable insert conflicts are bounded", async () => {
  lockUserByCognitoSub.mock.mockImplementation(async () => undefined);
  createProfile.mock.mockImplementation(async () => undefined);
  assert.deepEqual(await synchronizeUser(identity, "PATIENT"), {
    status: "database-unavailable",
  });
  assert.equal(createProfile.mock.callCount(), 3);
});

for (const [code, status] of [
  ["08006", "database-unavailable"],
  ["XX000", "database-error"],
] as const) {
  test(`returns a typed ${status} without exposing query details`, async () => {
    lockUserByCognitoSub.mock.mockImplementationOnce(async () => {
      throw queryFailure(code);
    });
    assert.deepEqual(await synchronizeUser(identity, "PATIENT"), { status });
  });
}
