import assert from "node:assert/strict";
import { afterEach, beforeEach, mock, test } from "node:test";
import { startSession } from "@/features/auth/server/session";
import { epochSeconds } from "@/features/auth/server/session-cookies";
import {
  adminGetUser,
  config,
  cookieJar,
  findUserByCognitoSub,
  getUser,
  initiate,
  issuer,
  listDirectoryUsers,
  listGroups,
  requestHeaders,
  signJwt,
} from "@/features/auth/server/session-test-setup.mjs";
import type { ApplicationRole } from "@/features/authorization/role-policy";
import {
  getMyAssignedPatientOverview,
  listMyAssignedPatients,
} from "./assigned-patient-service";
import {
  searchEligibleAssignmentAccounts,
  submitAssignmentActivation,
  submitAssignmentCreation,
  submitAssignmentRevocation,
} from "./assignment-actions";
import { listMyCareTeam } from "./care-team-service";

const uuid = (id: number) =>
  `e7100000-0000-4000-8000-${String(id).padStart(12, "0")}`;
function account(id: number, role: ApplicationRole) {
  return {
    id: uuid(id),
    sub: uuid(id + 10),
    username: `canonical-${id}`,
    name: `Synthetic ${role} fixture`,
    role,
    enabled: true,
    verified: true,
  };
}
type Account = ReturnType<typeof account>;
const admin = account(1, "ADMIN");
const patient = account(2, "PATIENT");
const doctor = account(3, "DOCTOR");
const nutritionist = account(4, "NUTRITIONIST");
const unrelated = account(5, "PATIENT");
const people = [admin, patient, doctor, nutritionist, unrelated];
const patientProfile = uuid(30);
const unrelatedProfile = uuid(31);
const assignmentId = uuid(50);
const created = "2026-12-16T15:00:00.123456Z";
const revoked = "2026-12-17T15:00:00.654321Z";
type Stored = {
  provider: Account;
  status: "PENDING" | "ACTIVE" | "REVOKED";
  scope: "MEDICAL" | "NUTRITION";
  revoked: string | null;
};
let queryUsers: typeof import("@/features/auth/server/session-test-setup.mjs").queryUsers;
let stored: Stored | undefined;
let actor: Account;
let restoreAudit: () => void;

async function signIn(person: Account) {
  cookieJar.clear();
  actor = person;
  const claims = { iss: issuer, exp: epochSeconds() + 360, sub: person.sub };
  const email = "actor@example.test";
  initiate.mock.mockImplementationOnce(async () => ({
    AuthenticationResult: {
      AccessToken: signJwt({
        ...claims,
        token_use: "access",
        client_id: config.clientId,
        username: person.username,
        scope: "aws.cognito.signin.user.admin",
        "cognito:groups": [person.role],
      }),
      IdToken: signJwt({
        ...claims,
        token_use: "id",
        aud: config.clientId,
        email,
        email_verified: true,
        name: person.name,
      }),
      RefreshToken: "synthetic-refresh",
    },
  }));
  assert.equal(
    (await startSession({ email, password: "Synthetic-Password123" })).status,
    "authenticated",
  );
}

function mockDatabase() {
  queryUsers.mock.mockImplementation(async ({ text }, params) => {
    if (/^(begin|commit|rollback)$/.test(text)) return { rows: [] };
    if (text.endsWith("for share")) {
      assert.ok(params.includes(patient.sub));
      assert.ok(
        params.includes(stored?.provider.sub ?? doctor.sub) ||
          params.includes(nutritionist.sub),
      );
      return { rows: [[patientProfile]] };
    }
    const state = (relationship: Stored) => [
      assignmentId,
      patientProfile,
      relationship.provider.id,
      relationship.status,
      relationship.scope,
      created,
      relationship.revoked,
    ];
    if (text.startsWith("insert into")) {
      const [patientId, providerId, status, scope] = params;
      const provider = people.find(({ id }) => id === providerId);
      assert.ok(provider);
      assert.equal(patientId, patientProfile);
      assert.equal(status, "PENDING");
      const approved = provider.role === "DOCTOR" ? "MEDICAL" : "NUTRITION";
      assert.equal(scope, approved);
      stored = { provider, status, scope: approved, revoked: null };
      return { rows: [state(stored)] };
    }
    if (text.startsWith("update")) {
      assert.ok(stored);
      assert.equal(params.at(-1), stored.status);
      if (params[0] === "ACTIVE") stored.status = "ACTIVE";
      else {
        assert.equal(params[0], "REVOKED");
        stored.status = "REVOKED";
        stored.revoked = revoked;
      }
      return { rows: [state(stored)] };
    }
    if (text.includes('left join "patient_profiles"')) {
      return {
        rows: people
          .filter(({ sub }) => params.includes(sub))
          .map((person) => [
            person.sub,
            person.id,
            person.name,
            person === patient ? patientProfile : null,
          ]),
      };
    }
    if (
      text.startsWith('select "patient_profiles"."id" from "patient_profiles"')
    ) {
      assert.ok(params.includes(actor.id) && params.includes(actor.sub));
      return {
        rows: [[actor === patient ? patientProfile : unrelatedProfile]],
      };
    }
    if (
      text.startsWith(
        'select "users"."id", "users"."cognito_sub" from "patient_profiles"',
      )
    )
      return { rows: [[patient.id, patient.sub]] };
    if (
      text.includes('from "users"') &&
      !text.includes('from "care_assignments"')
    ) {
      const provider = people.find(({ id }) => id === params[0]);
      assert.ok(provider);
      return { rows: [[provider.id, provider.sub]] };
    }
    if (
      text.includes('"owned_active_relationships"."id"') ||
      text.includes('"active_assignments"."id"')
    ) {
      const team = text.includes('"owned_active_relationships"."id"');
      const finalProjection = text.split(" from ")[0]?.includes('"full_name"');
      assert.match(text, /"care_assignments"\."revoked_at" is null/);
      assert.ok(params.includes("ACTIVE"));
      if (!stored || stored.status !== "ACTIVE") return { rows: [] };
      if (team) {
        if (!params.includes(patientProfile) || !params.includes(patient.id))
          return { rows: [] };
        if (finalProjection) {
          assert.ok(
            params.includes(stored.provider.sub) &&
              params.includes(stored.scope),
          );
          return { rows: [[assignmentId, stored.provider.name, created]] };
        }
        return {
          rows: [
            [
              assignmentId,
              created,
              stored.scope,
              stored.provider.id,
              stored.provider.sub,
            ],
          ],
        };
      }
      if (
        !params.includes(stored.provider.id) ||
        !params.includes(stored.scope) ||
        params.includes(unrelatedProfile)
      )
        return { rows: [] };
      if (finalProjection) {
        assert.ok(
          params.includes(assignmentId) && params.includes(patient.sub),
        );
        return { rows: [[patientProfile, patient.name, created]] };
      }
      return {
        rows: [
          [assignmentId, created, patientProfile, patient.id, patient.sub],
        ],
      };
    }
    assert.match(text, /from "care_assignments"/);
    return { rows: stored ? [state(stored)] : [] };
  });
}

beforeEach(async () => {
  ({ queryUsers } = await import(
    "@/features/auth/server/session-test-setup.mjs"
  ));
  for (const fn of [
    queryUsers,
    adminGetUser,
    findUserByCognitoSub,
    getUser,
    initiate,
    listDirectoryUsers,
    listGroups,
  ]) {
    fn.mock.restore();
    fn.mock.resetCalls();
  }
  const audit = mock.method(console, "info", () => {});
  restoreAudit = () => audit.mock.restore();
  cookieJar.clear();
  for (const person of people) {
    person.enabled = true;
    person.verified = true;
  }
  stored = undefined;
  requestHeaders.set("origin", "https://example.test");
  process.env.AUTH_SESSION_SECRET = "b1".repeat(32);
  process.env.COGNITO_USER_POOL_ID = config.userPoolId;
  process.env.COGNITO_CLIENT_ID = config.clientId;
  process.env.COGNITO_CLIENT_SECRET = config.clientSecret;
  process.env.AWS_REGION = "us-east-1";
  const attrs = (person: Account) => [
    { Name: "sub", Value: person.sub },
    { Name: "email_verified", Value: String(person.verified) },
    { Name: "email", Value: "private@example.test" },
  ];
  getUser.mock.mockImplementation(async () => ({
    Username: actor.username,
    UserAttributes: attrs(actor),
  }));
  findUserByCognitoSub.mock.mockImplementation(async (sub) => {
    const person = people.find(({ sub: expected }) => sub === expected);
    return (
      person && {
        id: person.id,
        cognitoSub: person.sub,
        fullName: person.name,
        timezone: "UTC",
      }
    );
  });
  listDirectoryUsers.mock.mockImplementation(async ({ input }) => ({
    Users: people
      .filter(
        (person) =>
          input.Filter === undefined ||
          input.Filter === `sub = "${person.sub}"`,
      )
      .map((person) => ({
        Username: person.username,
        Enabled: person.enabled,
        UserStatus: "CONFIRMED",
        Attributes: attrs(person),
      })),
  }));
  adminGetUser.mock.mockImplementation(async ({ input }) => {
    const person = people.find(({ username }) => username === input.Username);
    assert.ok(person);
    return {
      Username: person.username,
      Enabled: person.enabled,
      UserStatus: "CONFIRMED",
      UserAttributes: attrs(person),
    };
  });
  listGroups.mock.mockImplementation(async ({ input }) => {
    const person = people.find(({ username }) => username === input.Username);
    assert.ok(person);
    return { Groups: [{ GroupName: person.role }] };
  });
  mockDatabase();
});
afterEach(() => restoreAudit());

for (const [provider, role, scope] of [
  [doctor, "DOCTOR", "MEDICAL"],
  [nutritionist, "NUTRITIONIST", "NUTRITION"],
] as const) {
  test(`${scope} lifecycle controls both workspaces and the owning patient's visibility`, async () => {
    await signIn(admin);
    const selected = await searchEligibleAssignmentAccounts({
      role: "PATIENT",
      search: "",
    });
    const professionals = await searchEligibleAssignmentAccounts({
      role,
      search: "",
    });
    assert.equal(selected.status, "ready");
    assert.equal(professionals.status, "ready");
    if (selected.status !== "ready" || professionals.status !== "ready") return;
    const selection = {
      patientReference: selected.rows[0].reference,
      providerReference: professionals.rows[0].reference,
      providerRole: role,
    };
    assert.equal((await submitAssignmentCreation(selection)).status, "success");
    assert.equal(stored?.status, "PENDING");
    await signIn(provider);
    assert.deepEqual(await listMyAssignedPatients(role, { search: "" }), {
      status: "ready",
      rows: [],
      next: null,
    });
    await signIn(patient);
    assert.deepEqual(await listMyCareTeam(), {
      status: "ready",
      rows: [],
      next: null,
    });
    await signIn(admin);
    assert.equal(
      (
        await submitAssignmentActivation({
          assignmentId,
          expectedStatus: "PENDING",
        })
      ).status,
      "success",
    );
    await signIn(provider);
    assert.equal(
      (await getMyAssignedPatientOverview(role, patientProfile)).status,
      "ready",
    );
    assert.deepEqual(
      await getMyAssignedPatientOverview(role, unrelatedProfile),
      { status: "not-found" },
    );
    await signIn(patient);
    const team = await listMyCareTeam();
    assert.equal(team.status === "ready" && team.rows[0]?.careScope, scope);
    await signIn(unrelated);
    assert.deepEqual(await listMyCareTeam(), {
      status: "ready",
      rows: [],
      next: null,
    });

    await signIn(provider);
    provider.verified = false;
    assert.deepEqual(await getMyAssignedPatientOverview(role, patientProfile), {
      status: "forbidden",
    });
    await signIn(patient);
    assert.deepEqual(await listMyCareTeam(), {
      status: "ready",
      rows: [],
      next: null,
    });
    provider.verified = true;
    const restored = await listMyCareTeam();
    assert.equal(
      restored.status === "ready" && restored.rows[0]?.id,
      assignmentId,
    );
    await signIn(admin);
    assert.equal(
      (
        await submitAssignmentRevocation({
          assignmentId,
          expectedStatus: "PENDING",
        })
      ).status,
      "stale",
    );
    assert.equal(
      (
        await submitAssignmentRevocation({
          assignmentId,
          expectedStatus: "ACTIVE",
        })
      ).status,
      "success",
    );
    assert.equal(
      (
        await submitAssignmentRevocation({
          assignmentId,
          expectedStatus: "ACTIVE",
        })
      ).status,
      "already-revoked",
    );
    assert.equal(stored?.revoked, revoked);
    await signIn(provider);
    assert.deepEqual(await getMyAssignedPatientOverview(role, patientProfile), {
      status: "not-found",
    });
    await signIn(patient);
    assert.deepEqual(await listMyCareTeam(), {
      status: "ready",
      rows: [],
      next: null,
    });
  });
}

test("administrator assignment actions require fresh email verification despite an existing verified token", async () => {
  await signIn(admin);
  admin.verified = false;
  assert.equal(
    (await searchEligibleAssignmentAccounts({ role: "PATIENT", search: "" }))
      .status,
    "forbidden",
  );
  assert.equal(
    (
      await submitAssignmentRevocation({
        assignmentId,
        expectedStatus: "ACTIVE",
      })
    ).status,
    "forbidden",
  );
  assert.equal(queryUsers.mock.callCount(), 0);
});
