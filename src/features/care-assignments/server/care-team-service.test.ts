import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import { renderToReadableStream, renderToStaticMarkup } from "react-dom/server";
import PatientCareTeamPage from "@/app/(dashboard)/patient/care-team/page";
import { startSession } from "@/features/auth/server/session";
import {
  cookieName,
  epochSeconds,
} from "@/features/auth/server/session-cookies";
import {
  adminGetUser,
  applicationUser,
  config,
  cookieJar,
  findUserByCognitoSub,
  getCognitoConnection,
  getUser,
  initiate,
  issuer,
  listDirectoryUsers,
  listGroups,
  requestHeaders,
  signJwt,
} from "@/features/auth/server/session-test-setup.mjs";
import type { ApplicationRole } from "@/features/authorization/role-policy";
import { withAppRouter } from "@/shared/components/route-button-test-support";
import type { ProfessionalRole } from "../assignment-types";
import { CareTeamLoading } from "../components/care-team-view";
import { loadMyCareTeam } from "./care-team-actions";
import { listMyCareTeam } from "./care-team-service";

const date = "2026-12-16T01:02:03.123456Z";
const filters = { scope: "ALL" };
const patientProfileId = uuid(6, 1);
const otherProfileId = uuid(6, 2);
const otherSubject = uuid(7, 2);
const otherUserId = uuid(8, 2);
const professionals = Array.from({ length: 21 }, (_, index) =>
  fixture(index + 1, index % 4 < 2 ? "DOCTOR" : "NUTRITIONIST"),
);
const doctor = professionals[0];
const nutritionist = professionals[2];
let queryUsers: typeof import("@/features/auth/server/session-test-setup.mjs").queryUsers;
let patientEnabled: boolean;
let patientVerified: boolean;
let actorSub: string;
let actorUser: string;
let actorRole: ApplicationRole;

function uuid(namespace: number, index: number) {
  return `${String(namespace).padStart(8, "0")}-907f-471b-a2db-${String(index).padStart(12, "0")}`;
}

function fixture(index: number, role: ProfessionalRole) {
  return {
    id: uuid(1, index),
    idUser: uuid(2, index),
    sub: uuid(3, index),
    username: `canonical-professional-${index}`,
    name: `Synthetic professional ${index}`,
    role,
    scope: role === "DOCTOR" ? ("MEDICAL" as const) : ("NUTRITION" as const),
  };
}

type Professional = ReturnType<typeof fixture>;

function providerAttributes(
  person: Professional,
  verified = true,
  subject = person.sub,
) {
  return [
    { Name: "sub", Value: subject },
    { Name: "email", Value: "private-professional@example.test" },
    { Name: "email_verified", Value: String(verified) },
  ];
}

function accountMocks({
  suspended,
  unverified,
  groupIssue,
  noGroup,
  wrongSubject,
  wrongUsername,
  temporary,
  changedRole,
}: {
  suspended?: Professional;
  unverified?: Professional;
  groupIssue?: Professional;
  noGroup?: Professional;
  wrongSubject?: Professional;
  wrongUsername?: Professional;
  temporary?: Professional;
  changedRole?: Professional;
} = {}) {
  listDirectoryUsers.mock.mockImplementation(async ({ input }) => ({
    Users: professionals
      .filter(({ sub }) => input.Filter === `sub = "${sub}"`)
      .map(({ username, sub }) => ({
        Username: username,
        Attributes: [{ Name: "sub", Value: sub }],
      })),
  }));
  adminGetUser.mock.mockImplementation(async ({ input }) => {
    if (input.Username === "canonical-patient")
      return {
        Username: input.Username,
        Enabled: patientEnabled,
        UserAttributes: [
          { Name: "sub", Value: actorSub },
          { Name: "email_verified", Value: String(patientVerified) },
        ],
      };
    const person = professionals.find(
      ({ username }) => input.Username === username,
    );
    assert.ok(person);
    return {
      Username:
        person === wrongUsername
          ? "unexpected-canonical-name"
          : person.username,
      Enabled: person !== suspended,
      UserStatus: person === temporary ? "FORCE_CHANGE_PASSWORD" : "CONFIRMED",
      UserAttributes: providerAttributes(
        person,
        person !== unverified,
        person === wrongSubject ? uuid(9, 1) : person.sub,
      ),
    };
  });
  listGroups.mock.mockImplementation(async ({ input }) => {
    const person = professionals.find(
      ({ username }) => username === input.Username,
    );
    if (input.Username === "canonical-patient")
      return { Groups: [{ GroupName: actorRole }] };
    assert.ok(person);
    let groups: string[] = [person.role];
    if (person === groupIssue) groups = [person.role, "ADMIN"];
    if (person === noGroup) groups = ["UNRECOGNIZED"];
    if (person === changedRole)
      groups = [person.role === "DOCTOR" ? "NUTRITIONIST" : "DOCTOR"];
    return { Groups: groups.map((GroupName) => ({ GroupName })) };
  });
}

async function signIn(
  role: ApplicationRole = "PATIENT",
  subject = applicationUser.cognitoSub,
) {
  actorRole = role;
  actorSub = subject;
  actorUser = subject === otherSubject ? otherUserId : applicationUser.id;
  const claims = { iss: issuer, exp: epochSeconds() + 300, sub: subject };
  const email = "patient-actor@example.test";
  initiate.mock.mockImplementationOnce(async () => ({
    AuthenticationResult: {
      AccessToken: signJwt({
        ...claims,
        token_use: "access",
        client_id: config.clientId,
        username: "canonical-patient",
        scope: "aws.cognito.signin.user.admin",
        "cognito:groups": [role],
      }),
      IdToken: signJwt({
        ...claims,
        token_use: "id",
        aud: config.clientId,
        email,
        email_verified: true,
        name: "Synthetic patient",
      }),
      RefreshToken: "synthetic-care-team-refresh",
    },
  }));
  getUser.mock.mockImplementation(async () => ({
    Username: "canonical-patient",
    UserAttributes: [{ Name: "sub", Value: actorSub }],
  }));
  findUserByCognitoSub.mock.mockImplementation(async (requested) =>
    requested === subject
      ? { ...applicationUser, cognitoSub: subject, id: actorUser }
      : undefined,
  );
  assert.equal(
    (await startSession({ email, password: "Synthetic-Test123" })).status,
    "authenticated",
  );
}

function candidate(person: Professional) {
  return [person.id, date, person.scope, person.idUser, person.sub];
}

function isProfileLookup(text: string) {
  return text.startsWith(
    'select "patient_profiles"."id" from "patient_profiles"',
  );
}

function hasNameProjection(text: string) {
  return text.split(" from ")[0]?.includes('"full_name"') ?? false;
}

function assertOwnership(text: string, params: unknown[]) {
  assert.match(text, /"patient_profiles"\."user_id" = \$\d+/);
  assert.match(text, /"care_team_owner"\."cognito_sub" = \$\d+/);
  assert.ok(params.includes(actorUser));
  assert.ok(params.includes(actorSub));
  assert.doesNotMatch(
    text,
    /diagnosis|glucose|prescription|medication|onboarding_completed_at/i,
  );
}

function assertActive(text: string, params: unknown[], scope = "ALL") {
  assertOwnership(text, params);
  assert.match(text, /"care_assignments"\."patient_id" = \$\d+/);
  assert.match(text, /"care_assignments"\."status" = \$\d+/);
  assert.match(text, /"care_assignments"\."revoked_at" is null/);
  assert.ok(
    params.includes(
      actorSub === otherSubject ? otherProfileId : patientProfileId,
    ),
  );
  assert.ok(params.includes("ACTIVE"));
  if (scope === "ALL")
    assert.match(text, /"care_assignments"\."care_scope" is not null/);
  else assert.ok(params.includes(scope));
}

function readTeam(inspected = [doctor, nutritionist], projected = inspected) {
  queryUsers.mock.mockImplementation(async ({ text }, params) => {
    if (isProfileLookup(text)) {
      assertOwnership(text, params);
      return {
        rows: [[actorSub === otherSubject ? otherProfileId : patientProfileId]],
      };
    }
    assertActive(text, params);
    if (hasNameProjection(text)) {
      return {
        rows: projected
          .filter(({ id }) => params.includes(id))
          .map(({ id, name }) => [id, name, date]),
      };
    }
    assert.match(text, /"users"\."cognito_sub" is not null/);
    return { rows: inspected.map(candidate) };
  });
}

async function renderPage() {
  const stream = await renderToReadableStream(
    withAppRouter(PatientCareTeamPage()),
  );
  await stream.allReady;
  return (await new Response(stream).text()).replaceAll("<!-- -->", "");
}

beforeEach(async () => {
  ({ queryUsers } = await import(
    "@/features/auth/server/session-test-setup.mjs"
  ));
  for (const fn of [
    queryUsers,
    adminGetUser,
    findUserByCognitoSub,
    getCognitoConnection,
    getUser,
    initiate,
    listDirectoryUsers,
    listGroups,
  ]) {
    fn.mock.restore();
    fn.mock.resetCalls();
  }
  patientEnabled = true;
  patientVerified = true;
  actorRole = "PATIENT";
  actorSub = applicationUser.cognitoSub;
  actorUser = applicationUser.id;
  cookieJar.clear();
  requestHeaders.set("origin", "https://example.test");
  process.env.AUTH_SESSION_SECRET = "ad".repeat(32);
  process.env.COGNITO_USER_POOL_ID = config.userPoolId;
  process.env.COGNITO_CLIENT_ID = config.clientId;
  process.env.COGNITO_CLIENT_SECRET = config.clientSecret;
  process.env.AWS_REGION = "us-east-1";
  accountMocks();
});

test("own care team shows multiple doctors and nutritionists without an onboarding requirement", async () => {
  await signIn();
  const selected = professionals.slice(0, 4);
  readTeam(selected);
  const result = await listMyCareTeam();
  assert.deepEqual(result, {
    status: "ready",
    next: null,
    rows: selected.map(({ id, name, role, scope }) => ({
      id,
      name,
      role,
      careScope: scope,
      assignedAt: date,
    })),
  });
  assert.equal(queryUsers.mock.callCount(), 3);
  assert.equal(listDirectoryUsers.mock.callCount(), 4);
});

test("category filtering applies the approved scope before eligibility and in the final query", async () => {
  await signIn();
  queryUsers.mock.mockImplementation(async ({ text }, params) => {
    if (isProfileLookup(text)) return { rows: [[patientProfileId]] };
    assertActive(text, params, "NUTRITION");
    assert.match(text, /"care_assignments"\."care_scope" = \$\d+/);
    return {
      rows: hasNameProjection(text)
        ? [[nutritionist.id, nutritionist.name, date]]
        : [candidate(nutritionist)],
    };
  });
  assert.deepEqual(await listMyCareTeam({ scope: "NUTRITION" }), {
    status: "ready",
    next: null,
    rows: [
      {
        id: nutritionist.id,
        name: nutritionist.name,
        role: "NUTRITIONIST",
        careScope: "NUTRITION",
        assignedAt: date,
      },
    ],
  });
  assert.equal(listDirectoryUsers.mock.callCount(), 1);
});

for (const accountRole of ["ADMIN", "DOCTOR", "NUTRITIONIST"] as const) {
  test(`${accountRole} cannot read a care team via action or direct URL`, async () => {
    await signIn(accountRole);
    assert.deepEqual(await loadMyCareTeam(filters), { status: "forbidden" });
    const html = await renderPage();
    assert.match(html, /cannot access|does not have access/);
    assert.doesNotMatch(html, /Synthetic professional|Professional category/);
    assert.equal(queryUsers.mock.callCount(), 0);
  });
}

test("signed-out, tampered session and missing action origin fail before database reads", async () => {
  assert.deepEqual(await listMyCareTeam(), { status: "unauthenticated" });
  await signIn();
  requestHeaders.delete("origin");
  assert.deepEqual(await loadMyCareTeam(filters), { status: "forbidden" });
  const accessCookie = cookieJar.get(cookieName("access"));
  assert.ok(accessCookie);
  cookieJar.set(cookieName("access"), {
    ...accessCookie,
    value: "synthetic-tampered-token",
  });
  assert.equal((await listMyCareTeam()).status, "unauthenticated");
  assert.equal(queryUsers.mock.callCount(), 0);
});

test("patient suspension, current email unverified, and changed current role deny patient data", async () => {
  await signIn();
  patientEnabled = false;
  assert.deepEqual(await listMyCareTeam(), { status: "forbidden" });
  patientEnabled = true;
  patientVerified = false;
  assert.deepEqual(await listMyCareTeam(), { status: "forbidden" });
  patientVerified = true;
  actorRole = "DOCTOR";
  assert.notEqual((await listMyCareTeam()).status, "ready");
  assert.equal(queryUsers.mock.callCount(), 0);
});

test("patient identity cannot be supplied from the browser and a missing profile stays read-only", async () => {
  await signIn();
  assert.deepEqual(
    await loadMyCareTeam({ ...filters, patientProfileId: otherProfileId }),
    { status: "invalid-input" },
  );
  assert.deepEqual(await listMyCareTeam(otherProfileId), {
    status: "invalid-input",
  });
  assert.equal(queryUsers.mock.callCount(), 0);
  queryUsers.mock.mockImplementation(async ({ text }, params) => {
    assert.ok(isProfileLookup(text));
    assertOwnership(text, params);
    return { rows: [] };
  });
  assert.deepEqual(await listMyCareTeam(), { status: "profile-missing" });
  assert.equal(listDirectoryUsers.mock.callCount(), 0);
});

for (const [label, relationship] of [
  [
    "pending",
    {
      status: "PENDING",
      scope: "MEDICAL",
      revoked: false,
      patient: patientProfileId,
    },
  ],
  [
    "revoked",
    {
      status: "REVOKED",
      scope: "MEDICAL",
      revoked: true,
      patient: patientProfileId,
    },
  ],
  [
    "unclassified",
    {
      status: "ACTIVE",
      scope: null,
      revoked: false,
      patient: patientProfileId,
    },
  ],
  [
    "unrelated",
    {
      status: "ACTIVE",
      scope: "MEDICAL",
      revoked: false,
      patient: otherProfileId,
    },
  ],
] as const) {
  test(`${label} relationships are excluded by the ownership query`, async () => {
    await signIn();
    queryUsers.mock.mockImplementation(async ({ text }, params) => {
      if (isProfileLookup(text)) return { rows: [[patientProfileId]] };
      assertActive(text, params);
      const matches =
        relationship.status === "ACTIVE" &&
        relationship.scope !== null &&
        !relationship.revoked &&
        params.includes(relationship.patient);
      return { rows: matches ? [candidate(doctor)] : [] };
    });
    assert.deepEqual(await listMyCareTeam(), {
      status: "ready",
      rows: [],
      next: null,
    });
    assert.equal(listDirectoryUsers.mock.callCount(), 0);
  });
}

test("another patient's valid session resolves its own local profile", async () => {
  await signIn("PATIENT", otherSubject);
  readTeam([]);
  assert.deepEqual(await listMyCareTeam(), {
    status: "ready",
    rows: [],
    next: null,
  });
  const argumentsUsed = queryUsers.mock.calls.flatMap(
    ({ arguments: [, args] }) => args,
  );
  assert.ok(argumentsUsed.includes(otherProfileId));
  assert.ok(!argumentsUsed.includes(patientProfileId));
  assert.ok(!argumentsUsed.includes(applicationUser.id));
});

test("unlinked professional profiles are excluded in SQL before AWS lookup", async () => {
  await signIn();
  queryUsers.mock.mockImplementation(async ({ text }, params) => {
    if (isProfileLookup(text)) return { rows: [[patientProfileId]] };
    assertActive(text, params);
    assert.match(text, /"users"\."cognito_sub" is not null/);
    return { rows: [] };
  });
  assert.deepEqual(await listMyCareTeam(), {
    status: "ready",
    rows: [],
    next: null,
  });
  assert.equal(listDirectoryUsers.mock.callCount(), 0);
});

for (const reason of [
  "suspended",
  "unverified",
  "groupIssue",
  "noGroup",
  "wrongSubject",
  "wrongUsername",
  "temporary",
  "changedRole",
] as const) {
  test(`${reason} profession eligibility withholds the affected professional`, async () => {
    await signIn();
    accountMocks({ [reason]: doctor });
    readTeam();
    const result = await listMyCareTeam();
    assert.equal(result.status, "ready");
    if (result.status !== "ready") return;
    assert.deepEqual(
      result.rows.map(({ id }) => id),
      [nutritionist.id],
    );
  });
}

for (const professional of [doctor, nutritionist]) {
  test(`${professional.role} cross-role changes cannot display the previous relationship scope`, async () => {
    await signIn();
    accountMocks({ changedRole: professional });
    readTeam([professional]);
    assert.deepEqual(await listMyCareTeam(), {
      status: "ready",
      rows: [],
      next: null,
    });
    assert.equal(queryUsers.mock.callCount(), 2);
  });
}

test("provider restoration rechecks eligibility and leaves revoked relationships excluded", async () => {
  await signIn();
  readTeam([doctor]);
  accountMocks({ suspended: doctor });
  assert.deepEqual(await listMyCareTeam(), {
    status: "ready",
    rows: [],
    next: null,
  });
  accountMocks();
  const restored = await listMyCareTeam();
  assert.equal(restored.status === "ready" && restored.rows[0]?.id, doctor.id);
  readTeam([]);
  assert.deepEqual(await listMyCareTeam(), {
    status: "ready",
    rows: [],
    next: null,
  });
});

for (const change of [
  "revoked during eligibility",
  "revoked after eligibility",
  "new provider subject",
  "changed scope",
  "changed patient owner",
]) {
  test(`final protected read rejects a relationship ${change}`, async () => {
    await signIn();
    let changed = false;
    let verified = false;
    listDirectoryUsers.mock.mockImplementation(async () => {
      changed = change === "revoked during eligibility";
      return {
        Users: [
          {
            Username: doctor.username,
            Attributes: [{ Name: "sub", Value: doctor.sub }],
          },
        ],
      };
    });
    listGroups.mock.mockImplementation(async ({ input }) => {
      if (input.Username === "canonical-patient")
        return { Groups: [{ GroupName: "PATIENT" }] };
      verified = true;
      if (change !== "revoked during eligibility") changed = true;
      return { Groups: [{ GroupName: "DOCTOR" }] };
    });
    queryUsers.mock.mockImplementation(async ({ text }, params) => {
      if (isProfileLookup(text)) return { rows: [[patientProfileId]] };
      assertActive(text, params);
      if (!hasNameProjection(text)) return { rows: [candidate(doctor)] };
      assert.ok(changed && verified);
      assert.match(text, /"owned_active_relationships"\."id" = \$\d+/);
      assert.match(text, /"owned_active_relationships"\."care_scope" = \$\d+/);
      assert.match(text, /"users"\."cognito_sub" = \$\d+/);
      for (const key of [doctor.id, doctor.idUser, doctor.sub, doctor.scope])
        assert.ok(params.includes(key));
      return { rows: [] };
    });
    assert.deepEqual(await listMyCareTeam(), {
      status: "ready",
      rows: [],
      next: null,
    });
    assert.equal(queryUsers.mock.callCount(), 3);
  });
}

test("four concurrent checks and precise sparse page continuation retain the unprocessed row", async () => {
  await signIn();
  const sorted = [...professionals].reverse();
  const lastInspected = sorted[19];
  let concurrency = 0;
  let peak = 0;
  let lookups = 0;
  adminGetUser.mock.mockImplementation(async ({ input }) => {
    if (input.Username === "canonical-patient")
      return {
        Username: input.Username,
        Enabled: true,
        UserAttributes: [
          { Name: "sub", Value: actorSub },
          { Name: "email_verified", Value: "true" },
        ],
      };
    const person = professionals.find(
      ({ username }) => username === input.Username,
    );
    assert.ok(person);
    lookups++;
    peak = Math.max(peak, ++concurrency);
    await new Promise<void>((resolve) => setImmediate(resolve));
    concurrency--;
    return {
      Username: person.username,
      Enabled: person === doctor,
      UserStatus: "CONFIRMED",
      UserAttributes: providerAttributes(person),
    };
  });
  queryUsers.mock.mockImplementation(async ({ text }, params) => {
    if (isProfileLookup(text)) return { rows: [[patientProfileId]] };
    assertActive(text, params);
    assert.match(
      text,
      /order by "owned_active_relationships"\."assigned_at" desc, "owned_active_relationships"\."id" desc/,
    );
    if (hasNameProjection(text))
      return { rows: [[doctor.id, doctor.name, date]] };
    if (params.includes(lastInspected.id)) {
      assert.ok(params.includes(date));
      assert.match(
        text,
        /"care_assignments"\."assigned_at", "care_assignments"\."id"\) < \(\$\d+::timestamptz, \$\d+::uuid\)/,
      );
      return { rows: [candidate(doctor)] };
    }
    assert.equal(params.at(-1), 21);
    return { rows: sorted.map(candidate) };
  });
  const page = await loadMyCareTeam(filters);
  if (page.status !== "ready" || !page.next)
    return assert.fail("Missing sparse continuation");
  assert.deepEqual(page.rows, []);
  assert.equal(lookups, 20);
  assert.equal(peak, 4);
  assert.deepEqual(await loadMyCareTeam(filters, page.next), {
    status: "ready",
    next: null,
    rows: [
      {
        id: doctor.id,
        name: doctor.name,
        role: "DOCTOR",
        careScope: "MEDICAL",
        assignedAt: date,
      },
    ],
  });
  assert.equal(lookups, 21);
});

test("protected cursors reject expiry, tampering, another patient, role, pool and category", async (t) => {
  await signIn();
  listDirectoryUsers.mock.mockImplementation(async () => ({ Users: [] }));
  readTeam(professionals);
  const page = await listMyCareTeam();
  if (page.status !== "ready" || !page.next)
    return assert.fail("Missing cursor");
  const cursor = page.next;
  assert.equal(
    (await listMyCareTeam(filters, `A${cursor}`)).status,
    "invalid-cursor",
  );
  assert.equal(
    (await listMyCareTeam({ scope: "MEDICAL" }, cursor)).status,
    "invalid-cursor",
  );
  const connection = getCognitoConnection();
  assert.ok(connection);
  getCognitoConnection.mock.mockImplementation(() => ({
    ...connection,
    config: { ...connection.config, userPoolId: "us-east-1_AnotherPool" },
  }));
  assert.equal(
    (await listMyCareTeam(filters, cursor)).status,
    "invalid-cursor",
  );
  getCognitoConnection.mock.restore();
  await signIn("PATIENT", otherSubject);
  assert.equal(
    (await listMyCareTeam(filters, cursor)).status,
    "invalid-cursor",
  );
  await signIn("DOCTOR");
  assert.equal((await listMyCareTeam(filters, cursor)).status, "forbidden");
  const expiry = Date.now() + 10 * 60_000;
  t.mock.method(Date, "now", () => expiry);
  await signIn();
  assert.equal(
    (await listMyCareTeam(filters, cursor)).status,
    "invalid-cursor",
  );
  assert.equal(listDirectoryUsers.mock.callCount(), 20);
});

test("one six-second deadline covers lookup waves and prevents a partial response on expiry", async (t) => {
  await signIn();
  readTeam(professionals);
  const controller = new AbortController();
  const actualTimeout = AbortSignal.timeout;
  const timeout = t.mock.method(AbortSignal, "timeout", (ms: number) =>
    ms === 6_000 ? controller.signal : actualTimeout(ms),
  );
  listDirectoryUsers.mock.mockImplementation(async () => {
    controller.abort(new Error("synthetic time budget expired"));
    return { Users: [] };
  });
  assert.deepEqual(await listMyCareTeam(), { status: "unavailable" });
  assert.equal(
    timeout.mock.calls.filter(({ arguments: [ms] }) => ms === 6_000).length,
    1,
  );
  assert.ok(listDirectoryUsers.mock.callCount() <= 4);
  assert.equal(queryUsers.mock.callCount(), 2);
});

for (const failure of [
  "TimeoutError",
  "ExpiredTokenException",
  "TooManyRequestsException",
]) {
  test(`partial ${failure} withholds the entire page and yields safe retry feedback`, async () => {
    await signIn();
    readTeam();
    listDirectoryUsers.mock.mockImplementation(async ({ input }) => {
      if (input.Filter?.includes(nutritionist.sub))
        throw Object.assign(new Error("private provider response"), {
          name: failure,
        });
      return {
        Users: [
          {
            Username: doctor.username,
            Attributes: [{ Name: "sub", Value: doctor.sub }],
          },
        ],
      };
    });
    assert.deepEqual(await listMyCareTeam(), { status: "unavailable" });
    assert.equal(queryUsers.mock.callCount(), 2);
  });
}

test("database failure shows retry and differs from an empty or missing profile", async () => {
  await signIn();
  queryUsers.mock.mockImplementation(async () => {
    throw new Error("private database detail");
  });
  const html = await renderPage();
  assert.match(html, /Care team unavailable/);
  assert.match(html, /Try again/);
  assert.doesNotMatch(
    html,
    /private database detail|No healthcare professionals/,
  );
  readTeam([]);
  const empty = await renderPage();
  assert.match(empty, /No healthcare professionals are currently assigned/);
  assert.match(empty, /Care assignments are managed by your administrator/);
});

test("protected page groups both categories, renders only the care team projection, and has a safe skeleton", async () => {
  await signIn();
  readTeam();
  const html = await renderPage();
  assert.match(html, /My Care Team/);
  assert.match(html, /<h2[^>]*>Doctors<\/h2>/);
  assert.match(html, /<h2[^>]*>Nutritionists<\/h2>/);
  assert.match(html, /sm:grid-cols-2 xl:grid-cols-3/);
  assert.ok(html.includes(doctor.name));
  assert.ok(html.includes(nutritionist.name));
  for (const privateValue of [
    patientProfileId,
    actorSub,
    doctor.sub,
    doctor.username,
    doctor.idUser,
    "private-professional@example.test",
    "synthetic-care-team-refresh",
  ])
    assert.ok(!html.includes(privateValue));
  assert.doesNotMatch(
    html,
    /Revoke assignment|Activate assignment|Pending|Revoked|Remove professional|Appointment|Message professional/,
  );
  const loading = renderToStaticMarkup(CareTeamLoading());
  assert.match(loading, /Loading your care team/);
  assert.doesNotMatch(loading, /Synthetic professional/);
});
