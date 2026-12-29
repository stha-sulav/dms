import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import { renderToReadableStream } from "react-dom/server";
import DoctorDashboardPage from "@/app/(dashboard)/doctor/dashboard/page";
import DoctorOverviewPage from "@/app/(dashboard)/doctor/patients/[id]/page";
import DoctorPatientsPage from "@/app/(dashboard)/doctor/patients/page";
import NutritionistDashboardPage from "@/app/(dashboard)/nutritionist/dashboard/page";
import NutritionistOverviewPage from "@/app/(dashboard)/nutritionist/patients/[id]/page";
import NutritionistPatientsPage from "@/app/(dashboard)/nutritionist/patients/page";
import { startSession } from "@/features/auth/server/session";
import { epochSeconds } from "@/features/auth/server/session-cookies";
import {
  adminGetUser,
  applicationUser,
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
import { readClinicianDashboard } from "@/features/dashboards/server/clinician-dashboard";
import {
  renderWithAppRouter,
  withAppRouter,
} from "@/shared/components/route-button-test-support";
import {
  searchDoctorPatients,
  searchNutritionistPatients,
} from "./assigned-patient-actions";
import {
  getMyAssignedPatientOverview,
  listMyAssignedPatients,
} from "./assigned-patient-service";
import { saveTargetRange } from "./target-range-actions";

const date = "2026-12-16T01:02:03.123456Z";
const filters = { search: "" };
const subjects = Array.from({ length: 21 }, (_, index) => fixture(index + 1));
const first = subjects[0];
const otherActorSub = uuid(8, 1);
const roles = [
  ["DOCTOR", "MEDICAL"],
  ["NUTRITIONIST", "NUTRITION"],
] as const;
let queryUsers: typeof import("@/features/auth/server/session-test-setup.mjs").queryUsers;
let actorRole: ApplicationRole;
let actorSub: string;
let enabled: boolean;

test("name projection searches retain both assigned patients with the same display name", async (t) => {
  await signIn();
  process.env.COGNITO_PROFILE_ENABLED = "true";
  t.after(() => {
    delete process.env.COGNITO_PROFILE_ENABLED;
  });
  const sameName = "Synthetic Shared Name";
  const [one, two] = subjects;
  accounts();
  queryUsers.mock.mockImplementation(async ({ text }, params) => {
    assertScope(text, params, "MEDICAL");
    assert.match(
      text,
      /strpos\(lower\("users"\."full_name"\), lower\(\$\d+\)\)/,
    );
    assert.ok(params.includes(sameName.toLowerCase()));
    return {
      rows: isProjection(text)
        ? [
            [one.profileId, sameName, date],
            [two.profileId, sameName, date],
          ]
        : [candidate(one), candidate(two)],
    };
  });
  const found = await searchDoctorPatients({ search: sameName });
  assert.equal(found.status, "ready");
  if (found.status !== "ready") return;
  assert.deepEqual(
    found.rows.map((row) => row.name),
    [sameName, sameName],
  );
  assert.deepEqual(
    found.rows.map((row) => row.patientProfileId),
    [one.profileId, two.profileId],
  );
});

function uuid(prefix: number, index: number) {
  return `${prefix.toString().padStart(8, "0")}-907f-471b-a2db-${index.toString().padStart(12, "0")}`;
}

function fixture(index: number) {
  return {
    id: uuid(1, index),
    profileId: uuid(2, index),
    userId: uuid(3, index),
    subject: uuid(4, index),
    username: `canonical-patient-${index}`,
    name: `Synthetic patient ${index}`,
  };
}

type Patient = ReturnType<typeof fixture>;

function candidate(patient: Patient) {
  return [patient.id, date, patient.profileId, patient.userId, patient.subject];
}

function projection(patient: Patient) {
  return [patient.profileId, patient.name, date];
}

function accounts(overrides?: {
  suspended?: Patient;
  unverified?: Patient;
  conflicting?: Patient;
  differentRole?: Patient;
  pendingConfirmation?: Patient;
  subjectMismatch?: Patient;
}) {
  listDirectoryUsers.mock.mockImplementation(async ({ input }) => ({
    Users: subjects
      .filter(({ subject }) => input.Filter === `sub = "${subject}"`)
      .map(({ username, subject }) => ({
        Username: username,
        Attributes: [{ Name: "sub", Value: subject }],
      })),
  }));
  adminGetUser.mock.mockImplementation(async ({ input }) => {
    if (input.Username === "canonical-professional")
      return {
        Username: input.Username,
        Enabled: enabled,
        UserAttributes: [
          { Name: "sub", Value: actorSub },
          { Name: "email_verified", Value: "true" },
        ],
      };
    const patient = subjects.find(
      ({ username }) => username === input.Username,
    );
    assert.ok(patient);
    return {
      Username: patient.username,
      Enabled: patient !== overrides?.suspended,
      UserStatus:
        patient === overrides?.pendingConfirmation
          ? "FORCE_CHANGE_PASSWORD"
          : "CONFIRMED",
      UserAttributes: [
        {
          Name: "sub",
          Value:
            patient === overrides?.subjectMismatch
              ? uuid(9, 1)
              : patient.subject,
        },
        { Name: "email", Value: "test-patient@example.test" },
        {
          Name: "email_verified",
          Value: patient === overrides?.unverified ? "false" : "true",
        },
      ],
    };
  });
  listGroups.mock.mockImplementation(async ({ input }) => {
    const patient = subjects.find(
      ({ username }) => username === input.Username,
    );
    const groups =
      input.Username === "canonical-professional"
        ? [actorRole]
        : patient && patient === overrides?.conflicting
          ? ["PATIENT", "ADMIN"]
          : patient && patient === overrides?.differentRole
            ? ["DOCTOR"]
            : ["PATIENT"];
    return { Groups: groups.map((GroupName) => ({ GroupName })) };
  });
}

async function signIn(
  role: ApplicationRole = "DOCTOR",
  sub = applicationUser.cognitoSub,
) {
  actorRole = role;
  actorSub = sub;
  const claims = { iss: issuer, exp: epochSeconds() + 300, sub };
  const email = "test-professional@example.test";
  initiate.mock.mockImplementationOnce(async () => ({
    AuthenticationResult: {
      AccessToken: signJwt({
        ...claims,
        token_use: "access",
        client_id: config.clientId,
        username: "canonical-professional",
        scope: "aws.cognito.signin.user.admin",
        "cognito:groups": [role],
      }),
      IdToken: signJwt({
        ...claims,
        token_use: "id",
        aud: config.clientId,
        email,
        email_verified: true,
        name: "Synthetic professional",
      }),
      RefreshToken: "synthetic-refresh",
    },
  }));
  getUser.mock.mockImplementation(async () => ({
    Username: "canonical-professional",
    UserAttributes: [{ Name: "sub", Value: sub }],
  }));
  findUserByCognitoSub.mock.mockImplementation(async (requested) =>
    requested === sub
      ? {
          ...applicationUser,
          cognitoSub: sub,
          id: sub === otherActorSub ? uuid(8, 2) : applicationUser.id,
        }
      : undefined,
  );
  assert.equal(
    (await startSession({ email, password: "Synthetic-Test123" })).status,
    "authenticated",
  );
}

function assertScope(text: string, params: unknown[], scope: string) {
  assert.match(text, /"care_assignments"\."provider_id" = \$\d+/);
  assert.match(text, /"care_assignments"\."status" = \$\d+/);
  assert.match(text, /"care_assignments"\."revoked_at" is null/);
  assert.match(text, /"care_assignments"\."care_scope" = \$\d+/);
  assert.match(text, /"assigned_provider"\."cognito_sub" = \$\d+/);
  assert.ok(params.includes(actorSub));
  assert.ok(params.includes(applicationUser.id));
  assert.ok(params.includes("ACTIVE"));
  assert.ok(params.includes(scope));
  assert.doesNotMatch(
    text,
    /glucose|prescription|diagnosis|email|onboarding_completed_at/i,
  );
}

function isProjection(text: string) {
  return text.split(" from ")[0]?.includes('"full_name"') ?? false;
}

beforeEach(async () => {
  ({ queryUsers } = await import(
    "@/features/auth/server/session-test-setup.mjs"
  ));
  for (const fn of [
    adminGetUser,
    getUser,
    initiate,
    findUserByCognitoSub,
    listDirectoryUsers,
    listGroups,
    queryUsers,
  ]) {
    fn.mock.restore();
    fn.mock.resetCalls();
  }
  cookieJar.clear();
  enabled = true;
  actorRole = "DOCTOR";
  actorSub = applicationUser.cognitoSub;
  requestHeaders.set("origin", "https://example.test");
  process.env.AUTH_SESSION_SECRET = "ac".repeat(32);
  process.env.COGNITO_USER_POOL_ID = config.userPoolId;
  process.env.COGNITO_CLIENT_ID = config.clientId;
  process.env.COGNITO_CLIENT_SECRET = config.clientSecret;
  process.env.AWS_REGION = "us-east-1";
  accounts();
});

for (const [role, scope] of roles) {
  test(`${role} dashboard counts eligible patients and only records authored for their active assignments`, async () => {
    await signIn(role);
    const second = subjects[1];
    const unassigned = subjects[2];
    const page =
      role === "DOCTOR" ? DoctorDashboardPage : NutritionistDashboardPage;
    const table = role === "DOCTOR" ? "prescriptions" : "diet_plans";
    const author = role === "DOCTOR" ? "doctor_id" : "nutritionist_id";
    const metric =
      role === "DOCTOR" ? "Prescriptions I issued" : "Diet plans I authored";
    const recordRows = [
      { patient: first, author: applicationUser.id },
      { patient: second, author: applicationUser.id },
      { patient: first, author: uuid(8, 2) },
      { patient: unassigned, author: applicationUser.id },
    ];
    let revoked = false;
    queryUsers.mock.mockImplementation(async ({ text }, params) => {
      const assigned =
        actorSub === otherActorSub ? [] : revoked ? [first] : [first, second];
      if (text.includes(`from "${table}"`)) {
        assert.match(text, new RegExp(`"${table}"\\."${author}" = \\$1`));
        assert.match(text, /"care_assignments"\."revoked_at" is null/);
        assert.ok(params.includes(scope) && params.includes("ACTIVE"));
        assert.ok(params.includes(actorSub));
        for (const patient of assigned) {
          assert.ok(params.includes(patient.profileId));
          assert.ok(params.includes(patient.userId));
          assert.ok(params.includes(patient.subject));
        }
        assert.ok(!params.includes(unassigned.profileId));
        if (revoked) assert.ok(!params.includes(second.profileId));
        const total = recordRows.filter(
          ({ patient, author }) =>
            assigned.includes(patient) &&
            params.includes(patient.profileId) &&
            author === params[0],
        ).length;
        return { rows: [[String(total)]] };
      }
      if (actorSub !== otherActorSub) assertScope(text, params, scope);
      return {
        rows: isProjection(text)
          ? assigned.filter(({ id }) => params.includes(id)).map(projection)
          : assigned.map(candidate),
      };
    });
    const directory = await listMyAssignedPatients(role, filters);
    assert.equal(directory.status, "ready");
    let markup = renderWithAppRouter(await page());
    assert.match(
      markup,
      new RegExp(
        `Patients assigned to me</h3></div><p[^>]*>${directory.rows.length}</p>`,
      ),
    );
    assert.match(markup, new RegExp(`${metric}</h3></div><p[^>]*>2</p>`));
    assert.ok(
      markup.includes(`/${role.toLowerCase()}/patients/${first.profileId}`),
    );
    assert.ok(
      markup.includes(
        `/${role.toLowerCase()}/${role === "DOCTOR" ? "prescriptions" : "diet-plans"}/${first.profileId}`,
      ),
    );
    assert.ok(!markup.includes(unassigned.name));

    revoked = true;
    markup = renderWithAppRouter(await page());
    assert.match(markup, new RegExp(`${metric}</h3></div><p[^>]*>1</p>`));
    assert.ok(!markup.includes(second.name));

    cookieJar.clear();
    await signIn(role, otherActorSub);
    markup = renderWithAppRouter(await page());
    assert.match(markup, new RegExp(`${metric}</h3></div><p[^>]*>0</p>`));
    assert.match(markup, /No eligible patients assigned/);
    assert.ok(!markup.includes(first.name));
  });

  test(`${role} sees eligible ${scope} patients and a minimal overview`, async () => {
    await signIn(role);
    queryUsers.mock.mockImplementation(async ({ text }, params) => {
      assertScope(text, params, scope);
      if (isProjection(text)) {
        assert.ok(params.includes(first.id));
        assert.ok(params.includes(first.profileId));
        assert.ok(params.includes(first.userId));
        assert.ok(params.includes(first.subject));
        assert.match(text, /"users"\."cognito_sub" = \$\d+/);
        return {
          rows: params.includes(subjects[1].id)
            ? [projection(first), projection(subjects[1])]
            : [projection(first)],
        };
      }
      assert.match(text, /"users"\."cognito_sub" is not null/);
      return {
        rows: params.includes(first.profileId)
          ? [candidate(first)]
          : [candidate(first), candidate(subjects[1])],
      };
    });
    assert.deepEqual(await listMyAssignedPatients(role, filters), {
      status: "ready",
      rows: [first, subjects[1]].map((patient) => ({
        patientProfileId: patient.profileId,
        name: patient.name,
        careScope: scope,
        assignedAt: date,
      })),
      next: null,
    });
    assert.deepEqual(
      await getMyAssignedPatientOverview(role, first.profileId),
      {
        status: "ready",
        patient: { name: first.name, careScope: scope, assignedAt: date },
      },
    );
    assert.equal(queryUsers.mock.callCount(), 4);
  });
}

test("dashboard totals advance past the first assignment page and exclude ineligible accounts", async () => {
  await signIn();
  accounts({ suspended: subjects[1] });
  queryUsers.mock.mockImplementation(async ({ text }, params) => {
    if (text.includes('from "prescriptions"')) {
      const total = subjects.filter(({ profileId }) =>
        params.includes(profileId),
      ).length;
      return { rows: [[String(total)]] };
    }
    assertScope(text, params, "MEDICAL");
    if (isProjection(text)) {
      return {
        rows: subjects.filter(({ id }) => params.includes(id)).map(projection),
      };
    }
    return {
      rows: (params.includes(subjects[19].id)
        ? subjects.slice(20)
        : subjects
      ).map(candidate),
    };
  });
  const dashboard = await readClinicianDashboard("DOCTOR");
  assert.equal(dashboard?.patientTotal, 20);
  assert.equal(dashboard?.authoredTotal, 20);
  assert.equal(dashboard?.recentPatients.length, 5);
  assert.ok(
    dashboard.recentPatients.every(
      ({ patientProfileId }) => patientProfileId !== subjects[1].profileId,
    ),
  );
});

for (const [name, relationship] of [
  ["unassigned", null],
  ["pending", { status: "PENDING", scope: "MEDICAL", revoked: null }],
  ["revoked", { status: "REVOKED", scope: "MEDICAL", revoked: date }],
  ["unclassified", { status: "ACTIVE", scope: null, revoked: null }],
  ["wrong-scope", { status: "ACTIVE", scope: "NUTRITION", revoked: null }],
] as const) {
  test(`an ${name} patient is withheld before target lookup`, async () => {
    await signIn();
    queryUsers.mock.mockImplementation(async ({ text }, params) => {
      assertScope(text, params, "MEDICAL");
      assert.equal(isProjection(text), false);
      const matches =
        relationship &&
        relationship.status === params[2] &&
        relationship.scope === params[3] &&
        relationship.revoked === null;
      return { rows: matches ? [candidate(first)] : [] };
    });
    assert.deepEqual(
      await getMyAssignedPatientOverview("DOCTOR", first.profileId),
      { status: "not-found" },
    );
    assert.deepEqual(await listMyAssignedPatients("DOCTOR", filters), {
      status: "ready",
      rows: [],
      next: null,
    });
    assert.equal(listDirectoryUsers.mock.callCount(), 0);
  });
}

test("patient UUID validation and unrelated identifiers give the same safe result", async () => {
  await signIn();
  const bad = await getMyAssignedPatientOverview("DOCTOR", "not-a-uuid");
  assert.equal(queryUsers.mock.callCount(), 0);
  queryUsers.mock.mockImplementation(async () => ({ rows: [] }));
  assert.deepEqual(
    bad,
    await getMyAssignedPatientOverview("DOCTOR", uuid(9, 99)),
  );
  assert.equal(listDirectoryUsers.mock.callCount(), 0);
});

for (const reason of [
  "suspended",
  "unverified",
  "conflicting",
  "differentRole",
  "pendingConfirmation",
  "subjectMismatch",
] as const) {
  test(`a patient with ${reason} eligibility is withheld from the list and overview`, async () => {
    await signIn();
    accounts({ [reason]: first });
    queryUsers.mock.mockImplementation(async ({ text }) => {
      assert.equal(isProjection(text), false);
      return { rows: [candidate(first)] };
    });
    assert.deepEqual(await listMyAssignedPatients("DOCTOR", filters), {
      status: "ready",
      rows: [],
      next: null,
    });
    assert.deepEqual(
      await getMyAssignedPatientOverview("DOCTOR", first.profileId),
      { status: "not-found" },
    );
  });
}

test("revocation committed or a subject changed before the final query withholds the patient", async () => {
  await signIn();
  let checked = false;
  listGroups.mock.mockImplementation(async ({ input }) => {
    if (input.Username === "canonical-professional")
      return { Groups: [{ GroupName: actorRole }] };
    checked = true;
    return { Groups: [{ GroupName: "PATIENT" }] };
  });
  queryUsers.mock.mockImplementation(async ({ text }, params) => {
    assertScope(text, params, "MEDICAL");
    if (!isProjection(text)) return { rows: [candidate(first)] };
    assert.ok(checked);
    assert.match(text, /"active_assignments"\."id" = \$\d+/);
    assert.match(text, /"users"\."cognito_sub" = \$\d+/);
    assert.ok(params.includes(first.id));
    assert.ok(params.includes(first.subject));
    // The original row or subject binding no longer matches in this database snapshot.
    return { rows: [] };
  });
  assert.deepEqual(
    await getMyAssignedPatientOverview("DOCTOR", first.profileId),
    { status: "not-found" },
  );
  assert.deepEqual(await listMyAssignedPatients("DOCTOR", filters), {
    status: "ready",
    rows: [],
    next: null,
  });
  assert.equal(queryUsers.mock.callCount(), 4);
});

test("dependency failures return retryable unavailability without a patient projection", async () => {
  await signIn();
  queryUsers.mock.mockImplementation(async ({ text }) => {
    assert.equal(isProjection(text), false);
    return { rows: [candidate(first)] };
  });
  listDirectoryUsers.mock.mockImplementation(async () => {
    throw new Error("private Cognito detail");
  });
  assert.deepEqual(await listMyAssignedPatients("DOCTOR", filters), {
    status: "unavailable",
  });
  assert.deepEqual(
    await getMyAssignedPatientOverview("DOCTOR", first.profileId),
    { status: "unavailable" },
  );
  queryUsers.mock.mockImplementation(async () => {
    throw new Error("private database detail");
  });
  assert.deepEqual(
    await getMyAssignedPatientOverview("DOCTOR", first.profileId),
    { status: "unavailable" },
  );
});

test("directory inspects twenty candidates in groups of four and preserves sparse continuation", async () => {
  await signIn();
  const ordered = [...subjects].reverse();
  const lastInspected = ordered[19];
  let checking = 0;
  let peak = 0;
  let count = 0;
  adminGetUser.mock.mockImplementation(async ({ input }) => {
    if (input.Username === "canonical-professional")
      return {
        Username: input.Username,
        Enabled: true,
        UserAttributes: [
          { Name: "sub", Value: actorSub },
          { Name: "email_verified", Value: "true" },
        ],
      };
    const patient = subjects.find(
      ({ username }) => input.Username === username,
    );
    assert.ok(patient);
    count++;
    peak = Math.max(peak, ++checking);
    await new Promise<void>((done) => setImmediate(done));
    checking--;
    return {
      Username: patient.username,
      Enabled: patient === first,
      UserStatus: "CONFIRMED",
      UserAttributes: [
        { Name: "sub", Value: patient.subject },
        { Name: "email", Value: "mock@example.test" },
        { Name: "email_verified", Value: "true" },
      ],
    };
  });
  queryUsers.mock.mockImplementation(async ({ text }, params) => {
    assertScope(text, params, "MEDICAL");
    assert.ok(params.includes("synthetic_%"));
    assert.match(
      text,
      /strpos\(lower\("users"\."full_name"\), lower\(\$\d+\)\)/,
    );
    assert.match(
      text,
      /order by "active_assignments"\."assigned_at" desc, "active_assignments"\."id" desc/,
    );
    assert.doesNotMatch(text, /synthetic_%/);
    if (isProjection(text)) return { rows: [projection(first)] };
    if (params.includes(lastInspected.id)) {
      assert.ok(params.includes(date));
      assert.match(
        text,
        /"care_assignments"\."assigned_at", "care_assignments"\."id"\) < \(\$\d+::timestamptz, \$\d+::uuid\)/,
      );
      return { rows: [candidate(first)] };
    }
    assert.equal(params.at(-1), 21);
    return { rows: ordered.map(candidate) };
  });
  const search = { search: " Synthetic_% " };
  const page = await searchDoctorPatients(search);
  assert.equal(page.status, "ready");
  if (page.status !== "ready" || !page.next)
    return assert.fail("Missing sparse-page continuation");
  assert.deepEqual(page.rows, []);
  assert.equal(peak, 4);
  assert.equal(count, 20);
  assert.equal(queryUsers.mock.callCount(), 1);
  const following = await searchDoctorPatients(search, page.next);
  assert.deepEqual(following, {
    status: "ready",
    rows: [
      {
        patientProfileId: first.profileId,
        name: first.name,
        careScope: "MEDICAL",
        assignedAt: date,
      },
    ],
    next: null,
  });
  assert.equal(count, 21);
});

test("cursor rejects tampering, different filters, expiry, actor reuse, and a cross-role change", async (t) => {
  await signIn();
  accounts({ suspended: first });
  adminGetUser.mock.mockImplementation(async ({ input }) => {
    if (input.Username === "canonical-professional")
      return {
        Username: input.Username,
        Enabled: true,
        UserAttributes: [
          { Name: "sub", Value: actorSub },
          { Name: "email_verified", Value: "true" },
        ],
      };
    const patient = subjects.find(
      ({ username }) => input.Username === username,
    );
    assert.ok(patient);
    return {
      Username: patient.username,
      Enabled: false,
      UserAttributes: [{ Name: "sub", Value: patient.subject }],
    };
  });
  queryUsers.mock.mockImplementation(async () => ({
    rows: subjects.map(candidate),
  }));
  const page = await listMyAssignedPatients("DOCTOR", filters);
  if (page.status !== "ready" || !page.next)
    return assert.fail("Missing continuation");
  const cursor = page.next;
  assert.equal(
    (await listMyAssignedPatients("DOCTOR", filters, `A${cursor}`)).status,
    "invalid-cursor",
  );
  assert.equal(
    (await listMyAssignedPatients("DOCTOR", { search: "different" }, cursor))
      .status,
    "invalid-cursor",
  );
  await signIn("DOCTOR", otherActorSub);
  assert.equal(
    (await listMyAssignedPatients("DOCTOR", filters, cursor)).status,
    "invalid-cursor",
  );
  await signIn("NUTRITIONIST");
  assert.equal(
    (await listMyAssignedPatients("NUTRITIONIST", filters, cursor)).status,
    "invalid-cursor",
  );
  const expiry = Date.now() + 10 * 60_000;
  t.mock.method(Date, "now", () => expiry);
  await signIn();
  assert.equal(
    (await listMyAssignedPatients("DOCTOR", filters, cursor)).status,
    "invalid-cursor",
  );
  assert.equal(queryUsers.mock.callCount(), 1);
});

test("cross-role change, suspension, restoration and revocation recheck current authority", async () => {
  await signIn("DOCTOR");
  let relationshipActive = true;
  queryUsers.mock.mockImplementation(async ({ text }, params) => {
    if (!relationshipActive || !params.includes("MEDICAL")) return { rows: [] };
    return {
      rows: [isProjection(text) ? projection(first) : candidate(first)],
    };
  });
  assert.equal(
    (await getMyAssignedPatientOverview("DOCTOR", first.profileId)).status,
    "ready",
  );
  enabled = false;
  assert.equal(
    (await getMyAssignedPatientOverview("DOCTOR", first.profileId)).status,
    "forbidden",
  );
  enabled = true;
  assert.equal(
    (await getMyAssignedPatientOverview("DOCTOR", first.profileId)).status,
    "ready",
  );
  actorRole = "NUTRITIONIST";
  assert.notEqual(
    (await getMyAssignedPatientOverview("DOCTOR", first.profileId)).status,
    "ready",
  );
  await signIn("NUTRITIONIST");
  assert.equal(
    (await getMyAssignedPatientOverview("NUTRITIONIST", first.profileId))
      .status,
    "not-found",
  );
  await signIn("DOCTOR");
  relationshipActive = false;
  assert.equal(
    (await getMyAssignedPatientOverview("DOCTOR", first.profileId)).status,
    "not-found",
  );
});

async function renderPage(page: ReturnType<typeof DoctorPatientsPage>) {
  const stream = await renderToReadableStream(withAppRouter(page));
  await stream.allReady;
  return (await new Response(stream).text()).replaceAll("<!-- -->", "");
}

for (const [role, directory, details, otherDirectory, otherDetails] of [
  [
    "DOCTOR",
    DoctorPatientsPage,
    DoctorOverviewPage,
    NutritionistPatientsPage,
    NutritionistOverviewPage,
  ],
  [
    "NUTRITIONIST",
    NutritionistPatientsPage,
    NutritionistOverviewPage,
    DoctorPatientsPage,
    DoctorOverviewPage,
  ],
] as const) {
  test(`${role} direct URLs render only their authorized list and overview`, async () => {
    await signIn(role);
    queryUsers.mock.mockImplementation(async ({ text }) => ({
      rows: [isProjection(text) ? projection(first) : candidate(first)],
    }));
    const params = Promise.resolve({ id: first.profileId });
    const list = await renderPage(directory());
    const overview = await renderPage(details({ params }));
    assert.match(list, /My Patients/);
    assert.match(list, /View overview/);
    assert.match(list, /md:hidden/);
    assert.match(list, /md:block/);
    assert.match(overview, /Return to My Patients/);
    assert.match(overview, new RegExp(first.name));
    if (role === "DOCTOR") {
      assert.ok(
        overview.includes(`href="/doctor/medical-notes/${first.profileId}"`),
      );
    } else {
      assert.doesNotMatch(overview, /Open medical notes/);
    }
    assert.doesNotMatch(
      overview,
      /Create assignment|Activate assignment|Revoke assignment|Glucose|Prescription|test-patient@example/,
    );
    assert.ok(!overview.includes(first.subject));
    const denied = await Promise.all([
      renderPage(otherDirectory()),
      renderPage(otherDetails({ params })),
    ]);
    for (const html of denied) {
      assert.match(html, /cannot access|does not have access/);
      assert.ok(!html.includes(first.name));
    }
    // 4 for list and overview, plus 5 for the health panel: it re-verifies the assignment, then reads the profile and records.
    assert.equal(queryUsers.mock.callCount(), 9);
  });
}

for (const role of ["ADMIN", "PATIENT"] as const) {
  test(`${role} cannot obtain assigned patient records or search on professional routes`, async () => {
    await signIn(role);
    assert.equal((await searchDoctorPatients(filters)).status, "forbidden");
    assert.equal(
      (await searchNutritionistPatients(filters)).status,
      "forbidden",
    );
    assert.equal(
      (await getMyAssignedPatientOverview("DOCTOR", first.profileId)).status,
      "forbidden",
    );
    assert.equal(queryUsers.mock.callCount(), 0);
  });
}

test("signed-out and invalid-origin professional searches are rejected before patient queries", async () => {
  assert.equal((await searchDoctorPatients(filters)).status, "unauthenticated");
  await signIn("DOCTOR");
  assert.equal((await searchNutritionistPatients(filters)).status, "forbidden");
  requestHeaders.delete("origin");
  assert.equal((await searchDoctorPatients(filters)).status, "forbidden");
  assert.equal(queryUsers.mock.callCount(), 0);
});

test("target range saves are validated and limited to doctors before any patient record is written", async () => {
  const idle = { status: "idle" } as const;
  const valid = {
    patientId: first.profileId,
    targetGlucoseMin: "80",
    targetGlucoseMax: "160",
  };
  await signIn("DOCTOR");
  for (const [change, field] of [
    [{ targetGlucoseMax: "" }, "targetGlucoseMax"],
    [{ targetGlucoseMin: "" }, "targetGlucoseMin"],
    [{ targetGlucoseMax: "80" }, "targetGlucoseMax"],
    [{ targetGlucoseMin: "-5" }, "targetGlucoseMin"],
  ] as const) {
    const result = await saveTargetRange(idle, { ...valid, ...change });
    assert.equal(result.status, "error");
    assert.ok(result.status === "error" && result.fieldErrors?.[field]?.length);
  }
  assert.equal(
    (await saveTargetRange(idle, { ...valid, userId: first.userId })).status,
    "error",
  );
  assert.equal(queryUsers.mock.callCount(), 0);

  for (const role of ["NUTRITIONIST", "PATIENT"] as const) {
    await signIn(role);
    assert.equal((await saveTargetRange(idle, valid)).status, "error");
  }
  requestHeaders.delete("origin");
  await signIn("DOCTOR");
  assert.equal((await saveTargetRange(idle, valid)).status, "error");
  assert.ok(
    queryUsers.mock.calls.every(
      ({ arguments: [query] }) =>
        !/^update "patient_profiles"/.test(query.text),
    ),
  );
});
