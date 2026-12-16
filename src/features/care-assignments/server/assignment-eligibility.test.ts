import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import {
  adminGetUser,
  listDirectoryUsers,
  listGroups,
} from "@/features/auth/server/session-test-setup.mjs";
import {
  careScopeSchema,
  createAssignmentSchema,
} from "../schemas/assignment-schema";
import { checkAssignmentEligibility } from "./assignment-eligibility";
import { getProviderCareScope } from "./care-scope";

const candidate = {
  userId: "bd9a772f-71ef-4f1c-b358-575955c6b35c",
  subject: "68670c47-ff19-4d17-aac3-6c13ee217c2d",
};
const username = "canonical-not-subject";
const attrs = [
  { Name: "sub", Value: candidate.subject },
  { Name: "email", Value: "account@example.test" },
  { Name: "email_verified", Value: "true" },
];
const summary = { Username: username, Attributes: attrs };
const confirmed = {
  Username: username,
  Enabled: true,
  UserStatus: "CONFIRMED",
  UserAttributes: attrs,
} as const;

beforeEach(() => {
  for (const fn of [listDirectoryUsers, adminGetUser, listGroups]) {
    fn.mock.restore();
    fn.mock.resetCalls();
  }
  listDirectoryUsers.mock.mockImplementation(async () => ({
    Users: [summary],
  }));
  adminGetUser.mock.mockImplementation(async () => ({ ...confirmed }));
  listGroups.mock.mockImplementation(async () => ({
    Groups: [{ GroupName: "PATIENT" }],
  }));
});

for (const role of ["PATIENT", "DOCTOR", "NUTRITIONIST"] as const) {
  test(`fresh eligibility verifies a linked ${role} independently of onboarding`, async () => {
    listGroups.mock.mockImplementation(async () => ({
      Groups: [{ GroupName: role }],
    }));
    assert.deepEqual(await checkAssignmentEligibility(candidate, role), {
      status: "eligible",
      role,
    });
    assert.equal(
      listDirectoryUsers.mock.calls[0]?.arguments[0].input.Filter,
      `sub = "${candidate.subject}"`,
    );
    assert.equal(
      adminGetUser.mock.calls[0]?.arguments[0].input.Username,
      username,
    );
    assert.equal(
      listGroups.mock.calls[0]?.arguments[0].input.Username,
      username,
    );
  });
}

for (const role of ["PATIENT", "DOCTOR"] as const) {
  for (const [name, override] of [
    ["disabled", { Enabled: false }],
    [
      "unverified",
      {
        UserAttributes: attrs.map((a) =>
          a.Name === "email_verified" ? { ...a, Value: "false" } : a,
        ),
      },
    ],
    ["temporary password", { UserStatus: "FORCE_CHANGE_PASSWORD" as const }],
  ] as const) {
    test(`${name} ${role} is ineligible`, async () => {
      adminGetUser.mock.mockImplementation(async () => ({
        ...confirmed,
        ...override,
      }));
      assert.deepEqual(await checkAssignmentEligibility(candidate, role), {
        status: "ineligible",
      });
      assert.equal(listGroups.mock.callCount(), 0);
    });
  }
}

for (const [groups, status] of [
  [["ADMIN"], "ineligible"],
  [["PATIENT"], "ineligible"],
  [["unrelated-group"], "ineligible"],
  [["DOCTOR", "NUTRITIONIST"], "ambiguous-account"],
] as const) {
  test(`professional eligibility rejects group result ${groups.join(", ")}`, async () => {
    listGroups.mock.mockImplementation(async () => ({
      Groups: groups.map((GroupName) => ({ GroupName })),
    }));
    assert.deepEqual(await checkAssignmentEligibility(candidate, "DOCTOR"), {
      status,
    });
  });
}

test("missing profile, missing subject and missing Cognito account are distinguished from an outage", async () => {
  assert.deepEqual(await checkAssignmentEligibility(undefined, "PATIENT"), {
    status: "missing-account",
  });
  assert.deepEqual(
    await checkAssignmentEligibility({ ...candidate, subject: null }, "DOCTOR"),
    { status: "missing-account" },
  );
  assert.equal(listDirectoryUsers.mock.callCount(), 0);
  listDirectoryUsers.mock.mockImplementation(async () => ({ Users: [] }));
  assert.deepEqual(await checkAssignmentEligibility(candidate, "PATIENT"), {
    status: "missing-account",
  });
  assert.equal(adminGetUser.mock.callCount(), 0);
});

test("a second identity on the next Cognito page cannot authorize either identity", async () => {
  listDirectoryUsers.mock.mockImplementation(async ({ input }) =>
    input.PaginationToken
      ? { Users: [{ ...summary, Username: "other-canonical" }] }
      : { Users: [summary], PaginationToken: "next" },
  );
  assert.deepEqual(await checkAssignmentEligibility(candidate, "PATIENT"), {
    status: "ambiguous-account",
  });
  assert.equal(adminGetUser.mock.callCount(), 0);
});

test("malformed discovery and confirmation produce retry feedback instead of an empty eligibility result", async () => {
  listDirectoryUsers.mock.mockImplementationOnce(async () => ({
    Users: [{ ...summary, Username: undefined }],
  }));
  assert.deepEqual(await checkAssignmentEligibility(candidate, "PATIENT"), {
    status: "unavailable",
  });
  adminGetUser.mock.mockImplementationOnce(async () => ({
    ...confirmed,
    UserAttributes: [],
  }));
  assert.deepEqual(await checkAssignmentEligibility(candidate, "PATIENT"), {
    status: "unavailable",
  });
  adminGetUser.mock.mockImplementationOnce(async () => ({
    ...confirmed,
    UserStatus: undefined,
  }));
  assert.deepEqual(await checkAssignmentEligibility(candidate, "PATIENT"), {
    status: "unavailable",
  });
});

for (const [key, override] of [
  ["canonical", { Username: "wrong-canonical" }],
  ["subject", { UserAttributes: [{ Name: "sub", Value: candidate.userId }] }],
] as const) {
  test(`fresh AdminGetUser rejects a ${key} mismatch`, async () => {
    adminGetUser.mock.mockImplementation(async () => ({
      ...confirmed,
      ...override,
      UserAttributes:
        "UserAttributes" in override ? [...override.UserAttributes] : attrs,
    }));
    assert.deepEqual(await checkAssignmentEligibility(candidate, "PATIENT"), {
      status: "ambiguous-account",
    });
  });
}

for (const failure of [
  "TimeoutError",
  "ExpiredTokenException",
  "TooManyRequestsException",
  "AccessDeniedException",
]) {
  test(`${failure} is sanitized as unavailable`, async () => {
    adminGetUser.mock.mockImplementation(async () => {
      throw Object.assign(new Error("private-provider-detail"), {
        name: failure,
      });
    });
    assert.deepEqual(await checkAssignmentEligibility(candidate, "PATIENT"), {
      status: "unavailable",
    });
  });
}

test("scope and role are independently constrained, and the request cannot set scope or actor", () => {
  const input = {
    patientProfileId: candidate.userId,
    providerUserId: candidate.subject,
    providerRole: "DOCTOR",
  };
  assert.equal(createAssignmentSchema.safeParse(input).success, true);
  for (const invalid of [
    { ...input, patientProfileId: "invalid-uuid" },
    { ...input, providerRole: "ADMIN" },
    { ...input, careScope: "MEDICAL" },
    { ...input, actor: candidate.userId },
    { ...input, assignedAt: new Date() },
    { ...input, revokedAt: new Date() },
  ])
    assert.equal(createAssignmentSchema.safeParse(invalid).success, false);
  assert.deepEqual(
    ["DOCTOR", "NUTRITIONIST", "PATIENT", "ADMIN", "unknown"].map(
      getProviderCareScope,
    ),
    ["MEDICAL", "NUTRITION", undefined, undefined, undefined],
  );
  assert.equal(careScopeSchema.safeParse("OTHER").success, false);
  assert.equal(careScopeSchema.safeParse(null).success, false);
});
