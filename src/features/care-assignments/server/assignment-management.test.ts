import assert from "node:assert/strict";
import { afterEach, beforeEach, mock, test } from "node:test";
import { renderToReadableStream } from "react-dom/server";
import AssignmentDetailsPage from "@/app/(dashboard)/admin/assignments/[id]/page";
import NewAssignmentPage from "@/app/(dashboard)/admin/assignments/new/page";
import AdminAssignmentsPage from "@/app/(dashboard)/admin/assignments/page";
import { startSession } from "@/features/auth/server/session";
import { epochSeconds } from "@/features/auth/server/session-cookies";
import {
  adminGetUser,
  applicationUser,
  config,
  cookieJar,
  getUser,
  initiate,
  issuer,
  listDirectoryUsers,
  listGroups,
  requestHeaders,
  revalidatePath,
  signJwt,
} from "@/features/auth/server/session-test-setup.mjs";
import { withAppRouter } from "@/shared/components/route-button-test-support";
import { initialAssignmentFilters } from "../admin-assignment-types";
import {
  searchAssignments,
  searchEligibleAssignmentAccounts,
  submitAssignmentActivation,
  submitAssignmentCreation,
  submitAssignmentRevocation,
} from "./assignment-actions";
import {
  listAssignments,
  listEligibleAssignmentAccounts,
} from "./assignment-directory";
import { assignmentReferences } from "./assignment-references";
import { getAssignmentDetail } from "./assignment-service";

const actorSub = applicationUser.cognitoSub;
const key = "bc".repeat(32);
const assignmentId = "83ad194e-9b00-4f5b-94cb-2cf1c5f340fd";
const created = "2026-12-16T01:02:03.123456Z";
const revoked = "2026-12-17T01:02:03.000001Z";
const patient = fixture(1, "PATIENT");
const doctor = fixture(2, "DOCTOR");
const nutritionist = fixture(3, "NUTRITIONIST");
let queryUsers: typeof import("@/features/auth/server/session-test-setup.mjs").queryUsers;
let audit: ReturnType<typeof mock.method<typeof console, "info">>;
let actorEnabled: boolean;
let actorRole: string;

function uuid(namespace: number, offset: number) {
  return `${namespace.toString().padStart(8, "0")}-907f-471b-a2db-${offset.toString().padStart(12, "0")}`;
}

function fixture(index: number, role: "PATIENT" | "DOCTOR" | "NUTRITIONIST") {
  const subject = uuid(1, index);
  return {
    subject,
    id: uuid(2, index),
    profileId: uuid(3, index),
    display: `Application fixture ${index}`,
    role,
    discovery: {
      Username: `canonical-${index}`,
      Enabled: true,
      UserStatus: "CONFIRMED" as const,
      Attributes: [
        { Name: "sub", Value: subject },
        { Name: "email", Value: `account${index}@example.test` },
        { Name: "email_verified", Value: "true" },
      ],
    },
  };
}

type Target = ReturnType<typeof fixture>;

function targetMocks(
  targets = [patient, doctor, nutritionist],
  options: { ineligible?: Target; rebound?: Target; ambiguous?: Target } = {},
) {
  listDirectoryUsers.mock.mockImplementation(async ({ input }) => ({
    Users: targets
      .filter(
        (target) =>
          !input.Filter || input.Filter === `sub = "${target.subject}"`,
      )
      .map((target) => target.discovery),
  }));
  listGroups.mock.mockImplementation(async ({ input }) => ({
    Groups: (input.Username === "admin-canonical"
      ? [actorRole]
      : targets
          .filter(({ discovery }) => discovery.Username === input.Username)
          .flatMap((target) =>
            options.ambiguous === target
              ? [target.role, "ADMIN"]
              : [target.role],
          )
    ).map((GroupName) => ({ GroupName })),
  }));
  adminGetUser.mock.mockImplementation(async ({ input }) => {
    if (input.Username === "admin-canonical")
      return {
        Username: input.Username,
        Enabled: actorEnabled,
        UserAttributes: [
          { Name: "sub", Value: actorSub },
          { Name: "email_verified", Value: "true" },
        ],
      };
    const target = targets.find(
      ({ discovery }) => discovery.Username === input.Username,
    );
    if (!target) throw new Error("Unexpected target");
    return {
      ...target.discovery,
      Enabled: target !== options.ineligible,
      UserAttributes:
        target === options.rebound
          ? [{ Name: "sub", Value: uuid(8, 88) }]
          : target.discovery.Attributes,
    };
  });
}

async function signIn(role = "ADMIN") {
  actorRole = role;
  const claims = { iss: issuer, exp: epochSeconds() + 300, sub: actorSub };
  const email = "actor@example.test";
  initiate.mock.mockImplementationOnce(async () => ({
    AuthenticationResult: {
      AccessToken: signJwt({
        ...claims,
        token_use: "access",
        client_id: config.clientId,
        username: "admin-canonical",
        scope: "aws.cognito.signin.user.admin",
        "cognito:groups": [role],
      }),
      IdToken: signJwt({
        ...claims,
        token_use: "id",
        aud: config.clientId,
        email,
        email_verified: true,
        name: "Synthetic actor",
      }),
      RefreshToken: "synthetic-token",
    },
  }));
  getUser.mock.mockImplementation(async () => ({
    Username: "admin-canonical",
    UserAttributes: [{ Name: "sub", Value: actorSub }],
  }));
  assert.equal(
    (await startSession({ email, password: "Synthetic-Password123" })).status,
    "authenticated",
  );
}

function profileRow(target: Target) {
  return [
    target.subject,
    target.id,
    target.display,
    target.role === "PATIENT" ? target.profileId : null,
  ];
}

function summaries(
  index = 0,
  scope: string | null = "MEDICAL",
  status = "ACTIVE",
  at = created,
) {
  return [
    index ? uuid(4, index) : assignmentId,
    patient.display,
    doctor.display,
    scope,
    status,
    at,
    status === "REVOKED" ? revoked : null,
  ];
}

function storedAssignment(
  status = "PENDING",
  scope: string | null = "MEDICAL",
) {
  return [
    assignmentId,
    patient.profileId,
    doctor.id,
    status,
    scope,
    created,
    status === "REVOKED" ? revoked : null,
  ];
}

function selectionInput(target = doctor) {
  const references = assignmentReferences(actorSub, config.userPoolId);
  assert.ok(references);
  return {
    patientReference: references.sealSelection(
      { id: patient.profileId, subject: patient.subject },
      "PATIENT",
    ),
    providerReference: references.sealSelection(
      { id: target.id, subject: target.subject },
      target === nutritionist ? "NUTRITIONIST" : "DOCTOR",
    ),
    providerRole:
      target === nutritionist ? ("NUTRITIONIST" as const) : ("DOCTOR" as const),
  };
}

beforeEach(async () => {
  ({ queryUsers } = await import(
    "@/features/auth/server/session-test-setup.mjs"
  ));
  for (const fn of [
    queryUsers,
    adminGetUser,
    getUser,
    initiate,
    listDirectoryUsers,
    listGroups,
    revalidatePath,
  ]) {
    fn.mock.restore();
    fn.mock.resetCalls();
  }
  actorEnabled = true;
  actorRole = "ADMIN";
  cookieJar.clear();
  requestHeaders.set("origin", "https://example.test");
  process.env.AUTH_SESSION_SECRET = key;
  process.env.COGNITO_USER_POOL_ID = config.userPoolId;
  process.env.COGNITO_CLIENT_ID = config.clientId;
  process.env.COGNITO_CLIENT_SECRET = config.clientSecret;
  process.env.AWS_REGION = "us-east-1";
  audit = mock.method(console, "info", () => {});
  targetMocks();
});
afterEach(() => audit.mock.restore());

for (const role of [
  "PATIENT",
  "DOCTOR",
  "NUTRITIONIST",
  "disabled-admin",
  "signed-out",
]) {
  test(`${role} cannot list, select, or submit assignment mutations`, async () => {
    if (role !== "signed-out")
      await signIn(role === "disabled-admin" ? "ADMIN" : role);
    if (role === "disabled-admin") actorEnabled = false;
    const denied = role === "signed-out" ? "unauthenticated" : "forbidden";
    assert.equal(
      (await searchAssignments(initialAssignmentFilters)).status,
      denied,
    );
    assert.equal(
      (await searchEligibleAssignmentAccounts({ role: "PATIENT", search: "" }))
        .status,
      denied,
    );
    assert.equal(
      (await submitAssignmentCreation(selectionInput())).status,
      denied,
    );
    assert.equal(
      (
        await submitAssignmentActivation({
          assignmentId,
          expectedStatus: "PENDING",
        })
      ).status,
      denied,
    );
    assert.equal(
      (
        await submitAssignmentRevocation({
          assignmentId,
          expectedStatus: "ACTIVE",
        })
      ).status,
      denied,
    );
    assert.equal(queryUsers.mock.callCount(), 0);
    assert.equal(listDirectoryUsers.mock.callCount(), 0);
  });
}

test("directory filters are parameterized and project only assignment fields", async () => {
  await signIn();
  const filters = {
    patient: "  PAtient_% ",
    provider: "DOCtor",
    status: "ACTIVE",
    scope: "UNCLASSIFIED",
  };
  queryUsers.mock.mockImplementation(async ({ text }, params) => {
    assert.match(
      text,
      /strpos\(lower\("assignment_patient"\."full_name"\), lower\(\$1\)\)/,
    );
    assert.match(
      text,
      /strpos\(lower\("assignment_professional"\."full_name"\), lower\(\$2\)\)/,
    );
    assert.match(text, /"care_assignments"\."status" = \$3/);
    assert.match(text, /"care_scope" is null/);
    assert.doesNotMatch(
      text,
      /patient_%|cognito_sub|onboarding|diagnosis|email|glucose|medication/i,
    );
    assert.deepEqual(params, ["patient_%", "doctor", "ACTIVE", 21]);
    return { rows: [summaries(0, null)] };
  });
  const result = await searchAssignments(filters);
  assert.deepEqual(result, {
    status: "ready",
    rows: [
      {
        id: assignmentId,
        patientName: patient.display,
        providerName: doctor.display,
        careScope: null,
        status: "ACTIVE",
        assignedAt: created,
        revokedAt: null,
      },
    ],
    next: null,
  });
  assert.equal(listDirectoryUsers.mock.callCount(), 0);
});

test("directory keyset uses exact timestamp precision, a UUID tie-breaker, and a filter-bound cursor", async () => {
  await signIn();
  const filters = { ...initialAssignmentFilters, scope: "MEDICAL" as const };
  queryUsers.mock.mockImplementation(async ({ text }, params) => {
    assert.match(
      text,
      /order by "care_assignments"\."assigned_at" desc, "care_assignments"\."id" desc/,
    );
    if (params.length === 2) {
      assert.deepEqual(params, ["MEDICAL", 21]);
      return {
        rows: Array.from({ length: 21 }, (_, index) => summaries(21 - index)),
      };
    }
    assert.match(
      text,
      /\("care_assignments"\."assigned_at", "care_assignments"\."id"\) < \(\$2::timestamptz, \$3::uuid\)/,
    );
    assert.deepEqual(params, ["MEDICAL", created, uuid(4, 2), 21]);
    return { rows: [summaries(1)] };
  });
  const first = await listAssignments(filters);
  assert.equal(first.status, "ready");
  if (first.status !== "ready" || !first.next)
    return assert.fail("Missing cursor");
  assert.equal(first.rows.length, 20);
  assert.equal(
    (await listAssignments({ ...filters, scope: "NUTRITION" }, first.next))
      .status,
    "invalid-cursor",
  );
  assert.equal(
    (await listAssignments(filters, `${first.next}A`)).status,
    "invalid-cursor",
  );
  const next = await listAssignments(filters, first.next);
  assert.equal(next.status === "ready" && next.rows[0]?.id, uuid(4, 1));
  assert.equal(queryUsers.mock.callCount(), 2);
});

test("empty directory, invalid UUID, and database outages have safe outcomes", async () => {
  await signIn();
  queryUsers.mock.mockImplementation(async () => ({ rows: [] }));
  assert.deepEqual(await listAssignments(initialAssignmentFilters), {
    status: "ready",
    rows: [],
    next: null,
  });
  assert.equal((await getAssignmentDetail("bad-uuid")).status, "invalid-input");
  assert.equal((await getAssignmentDetail(assignmentId)).status, "not-found");
  queryUsers.mock.mockImplementation(async () => {
    throw new Error("private database error");
  });
  assert.equal(
    (await listAssignments(initialAssignmentFilters)).status,
    "unavailable",
  );
  assert.doesNotMatch(
    JSON.stringify(audit.mock.calls.map(({ arguments: args }) => args)),
    /private database error/,
  );
});

for (const target of [patient, doctor, nutritionist]) {
  test(`selector returns a linked eligible ${target.role} using verified account facts`, async () => {
    await signIn();
    queryUsers.mock.mockImplementation(async ({ text }) => {
      assert.doesNotMatch(text, /diagnosis|onboarding|email|date_of_birth/i);
      return { rows: [patient, doctor, nutritionist].map(profileRow) };
    });
    const result = await listEligibleAssignmentAccounts({
      role: target.role,
      search: target.display,
    });
    assert.equal(result.status, "ready");
    if (result.status !== "ready") return;
    assert.equal(result.rows.length, 1);
    const [option] = result.rows;
    assert.deepEqual(Object.keys(option).sort(), [
      "email",
      "name",
      "photoUrl",
      "profileCode",
      "reference",
    ]);
    const ref = assignmentReferences(
      actorSub,
      config.userPoolId,
    )?.openSelection(option.reference, target.role);
    assert.deepEqual(ref, {
      id: target.role === "PATIENT" ? target.profileId : target.id,
      subject: target.subject,
    });
    assert.ok(
      adminGetUser.mock.calls.some(
        ({ arguments: [command] }) =>
          command.input.Username === target.discovery.Username,
      ),
    );
  });
}

test("selector excludes missing profiles, wrong roles, disabled, unverified, temporary, conflicting and rebound accounts", async () => {
  const disabled = fixture(4, "DOCTOR");
  const unverified = fixture(5, "DOCTOR");
  unverified.discovery.Attributes[2].Value = "false";
  const rebound = fixture(6, "DOCTOR");
  const conflicting = fixture(7, "DOCTOR");
  const missing = fixture(8, "DOCTOR");
  const temporary = fixture(9, "DOCTOR");
  targetMocks(
    [
      doctor,
      nutritionist,
      disabled,
      unverified,
      rebound,
      conflicting,
      missing,
      temporary,
    ],
    {
      ineligible: disabled,
      rebound,
      ambiguous: conflicting,
    },
  );
  listDirectoryUsers.mock.mockImplementation(async () => ({
    Users: [
      doctor,
      nutritionist,
      disabled,
      unverified,
      rebound,
      conflicting,
      missing,
      temporary,
    ].map((target) =>
      target === temporary
        ? { ...target.discovery, UserStatus: "FORCE_CHANGE_PASSWORD" }
        : target.discovery,
    ),
  }));
  await signIn();
  queryUsers.mock.mockImplementation(async () => ({
    rows: [
      doctor,
      nutritionist,
      disabled,
      unverified,
      rebound,
      conflicting,
      temporary,
    ].map(profileRow),
  }));
  const result = await listEligibleAssignmentAccounts({
    role: "DOCTOR",
    search: "",
  });
  assert.equal(result.status === "ready" && result.rows.length, 1);
  assert.equal(
    result.status === "ready" && result.rows[0]?.name,
    doctor.display,
  );
  for (const target of [unverified, temporary, missing]) {
    assert.ok(
      !adminGetUser.mock.calls.some(
        ({ arguments: [command] }) =>
          command.input.Username === target.discovery.Username,
      ),
    );
  }
});

test("selector bounds pages and preserves continuation for a sparse batch", async () => {
  await signIn();
  const accounts = Array.from({ length: 20 }, (_, index) =>
    fixture(index + 10, "DOCTOR"),
  );
  listDirectoryUsers.mock.mockImplementation(async ({ input }) => {
    const start = Number(input.PaginationToken ?? 0);
    assert.equal(input.Limit, start >= 16 ? 20 : 20 - start);
    return {
      Users: accounts.slice(start, start + 4).map((target) => target.discovery),
      PaginationToken: start === 16 ? undefined : String(start + 4),
    };
  });
  queryUsers.mock.mockImplementation(async () => ({ rows: [] }));
  const first = await listEligibleAssignmentAccounts({
    role: "DOCTOR",
    search: "",
  });
  assert.equal(listDirectoryUsers.mock.callCount(), 4);
  assert.equal(first.status === "ready" && first.rows.length, 0);
  if (first.status !== "ready" || !first.next)
    return assert.fail("Sparse page lost continuation");
  assert.equal(
    (
      await listEligibleAssignmentAccounts(
        { role: "NUTRITIONIST", search: "" },
        first.next,
      )
    ).status,
    "invalid-cursor",
  );
  assert.equal(
    (
      await listEligibleAssignmentAccounts(
        { role: "DOCTOR", search: "other" },
        first.next,
      )
    ).status,
    "invalid-cursor",
  );
  const next = await listEligibleAssignmentAccounts(
    { role: "DOCTOR", search: "" },
    first.next,
  );
  assert.deepEqual(next, { status: "ready", rows: [], next: null });
  assert.equal(listDirectoryUsers.mock.callCount(), 5);
});

test("selector performs at most four simultaneous role lookups for a full batch", async () => {
  const targets = Array.from({ length: 20 }, (_, index) =>
    fixture(index + 10, "DOCTOR"),
  );
  targetMocks(targets);
  await signIn();
  let running = 0;
  let peak = 0;
  listGroups.mock.mockImplementation(async ({ input }) => {
    if (input.Username === "admin-canonical")
      return { Groups: [{ GroupName: "ADMIN" }] };
    peak = Math.max(peak, ++running);
    await new Promise<void>((resolve) => setImmediate(resolve));
    running--;
    return { Groups: [{ GroupName: "DOCTOR" }] };
  });
  queryUsers.mock.mockImplementation(async () => ({
    rows: targets.map(profileRow),
  }));
  const result = await listEligibleAssignmentAccounts({
    role: "DOCTOR",
    search: "",
  });
  assert.equal(result.status === "ready" && result.rows.length, 20);
  assert.equal(peak, 4);
  assert.equal(listDirectoryUsers.mock.callCount(), 1);
});

for (const failure of ["TimeoutError", "ExpiredTokenException"]) {
  test(`selector ${failure} returns service unavailable without provider details`, async () => {
    await signIn();
    listDirectoryUsers.mock.mockImplementation(async () => {
      throw Object.assign(new Error("private upstream"), { name: failure });
    });
    const result = await listEligibleAssignmentAccounts({
      role: "PATIENT",
      search: "",
    });
    assert.equal(result.status, "unavailable");
    assert.doesNotMatch(JSON.stringify(result), /private upstream/);
    assert.equal(queryUsers.mock.callCount(), 0);
  });
}

test("selection references expire and bind actor, pool, purpose, and expected role", async (t) => {
  const ref = selectionInput();
  const intended = assignmentReferences(actorSub, config.userPoolId);
  assert.ok(intended?.openSelection(ref.providerReference, "DOCTOR"));
  assert.equal(
    intended?.openSelection(ref.providerReference, "PATIENT"),
    undefined,
  );
  assert.equal(
    intended?.openSelection(ref.providerReference, "NUTRITIONIST"),
    undefined,
  );
  assert.equal(
    assignmentReferences(uuid(9, 1), config.userPoolId)?.openSelection(
      ref.providerReference,
      "DOCTOR",
    ),
    undefined,
  );
  assert.equal(
    assignmentReferences(actorSub, "another-pool")?.openSelection(
      ref.providerReference,
      "DOCTOR",
    ),
    undefined,
  );
  assert.equal(
    intended?.openDirectoryCursor(
      ref.providerReference,
      initialAssignmentFilters,
    ),
    undefined,
  );
  const expiry = Date.now() + 15 * 60_000;
  t.mock.method(Date, "now", () => expiry);
  await signIn();
  assert.equal(
    intended?.openSelection(ref.providerReference, "DOCTOR"),
    undefined,
  );
  assert.equal(
    (await submitAssignmentCreation(ref)).status,
    "invalid-selection",
  );
  assert.equal(queryUsers.mock.callCount(), 0);
});

function creationDatabase(
  target: Target,
  mode: "success" | "duplicate" | "unconfirmed" = "success",
) {
  let inserts = 0;
  queryUsers.mock.mockImplementation(async ({ text }, params) => {
    if (text === "begin" || text === "rollback") return { rows: [] };
    if (text === "commit") {
      if (mode === "unconfirmed")
        throw Object.assign(new Error("connection lost"), {
          code: "ECONNRESET",
        });
      return { rows: [] };
    }
    if (text.endsWith("for share")) return { rows: [[patient.profileId]] };
    if (text.includes('from "patient_profiles"'))
      return { rows: [[patient.id, patient.subject]] };
    if (text.includes('from "users"'))
      return { rows: [[target.id, target.subject]] };
    if (text.startsWith("insert")) {
      const scope = target === nutritionist ? "NUTRITION" : "MEDICAL";
      assert.deepEqual(params, [
        patient.profileId,
        target.id,
        "PENDING",
        scope,
      ]);
      if (mode === "duplicate" && ++inserts > 1)
        throw Object.assign(new Error("raw duplicate"), {
          code: "23505",
          constraint: "uq_care_current_assignment",
        });
      return {
        rows: [
          [
            assignmentId,
            patient.profileId,
            target.id,
            "PENDING",
            scope,
            created,
            null,
          ],
        ],
      };
    }
    assert.match(text, /from "care_assignments"/);
    return { rows: [storedAssignment()] };
  });
}

for (const target of [doctor, nutritionist]) {
  test(`origin-checked creation derives scope for ${target.role} and revalidates confirmed changes`, async () => {
    await signIn();
    creationDatabase(target);
    const result = await submitAssignmentCreation(selectionInput(target));
    assert.equal(result.status, "success");
    assert.equal("assignmentId" in result && result.assignmentId, assignmentId);
    assert.equal("assignment" in result, false);
    assert.deepEqual(
      revalidatePath.mock.calls.map(({ arguments: args }) => args[0]),
      [
        "/admin/assignments",
        `/admin/assignments/${assignmentId}`,
        "/admin/dashboard",
      ],
    );
    const entries = audit.mock.calls.map(({ arguments: args }) => args);
    assert.equal(entries.length, 1);
    assert.match(
      JSON.stringify(entries),
      /"action":"create".*"outcome":"success"/,
    );
    assert.doesNotMatch(
      JSON.stringify(entries),
      /Application fixture|@example|canonical-|synthetic-token/,
    );
  });
}

test("origin and strict inputs reject an invalid role, injected fields and mismatched selection purposes", async () => {
  await signIn();
  const selected = selectionInput();
  requestHeaders.delete("origin");
  assert.equal((await submitAssignmentCreation(selected)).status, "forbidden");
  assert.equal(
    (
      await submitAssignmentActivation({
        assignmentId,
        expectedStatus: "PENDING",
      })
    ).status,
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
  requestHeaders.set("origin", "https://example.test");
  assert.equal(
    (await submitAssignmentCreation({ ...selected, providerRole: "ADMIN" }))
      .status,
    "invalid-input",
  );
  assert.equal(
    (await submitAssignmentCreation({ ...selected, careScope: "MEDICAL" }))
      .status,
    "invalid-input",
  );
  assert.equal(
    (await submitAssignmentCreation({ ...selected, actor: actorSub })).status,
    "invalid-input",
  );
  assert.equal(
    (
      await submitAssignmentCreation({
        ...selected,
        providerRole: "NUTRITIONIST",
      })
    ).status,
    "invalid-selection",
  );
  assert.equal(queryUsers.mock.callCount(), 0);
  assert.equal(revalidatePath.mock.callCount(), 0);
});

test("rebound local subjects and ineligible targets cannot create an assignment", async () => {
  await signIn();
  const selected = selectionInput();
  queryUsers.mock.mockImplementation(async ({ text }) => {
    assert.doesNotMatch(text, /^(begin|insert)/);
    return {
      rows: text.includes('from "patient_profiles"')
        ? [[patient.id, patient.subject]]
        : [[doctor.id, nutritionist.subject]],
    };
  });
  assert.equal(
    (await submitAssignmentCreation(selected)).status,
    "invalid-selection",
  );
  creationDatabase(doctor);
  targetMocks([patient, doctor], { ineligible: doctor });
  assert.equal((await submitAssignmentCreation(selected)).status, "ineligible");
  targetMocks([patient, { ...doctor, role: "NUTRITIONIST" }]);
  assert.equal((await submitAssignmentCreation(selected)).status, "ineligible");
  assert.equal(revalidatePath.mock.callCount(), 0);
});

test("concurrent mocked creation returns one confirmed row and an authorized current-pair link", async () => {
  await signIn();
  creationDatabase(doctor, "duplicate");
  const input = selectionInput();
  const results = await Promise.all([
    submitAssignmentCreation(input),
    submitAssignmentCreation(input),
  ]);
  assert.deepEqual(results.map(({ status }) => status).sort(), [
    "conflict",
    "success",
  ]);
  const conflict = results.find(({ status }) => status === "conflict");
  assert.equal(
    conflict && "assignmentId" in conflict && conflict.assignmentId,
    assignmentId,
  );
  assert.equal(revalidatePath.mock.callCount(), 3);
});

test("unknown commit remains unconfirmed and leaves refresh to reconciliation", async () => {
  await signIn();
  creationDatabase(doctor, "unconfirmed");
  assert.equal(
    (await submitAssignmentCreation(selectionInput())).status,
    "unconfirmed",
  );
  assert.equal(revalidatePath.mock.callCount(), 0);
  assert.doesNotMatch(
    JSON.stringify(audit.mock.calls.map(({ arguments: args }) => args)),
    /connection lost/,
  );
});

test("pending activation and stale cancellation require a new active-revocation confirmation", async () => {
  await signIn();
  let status = "PENDING";
  let scope: string | null = null;
  queryUsers.mock.mockImplementation(async ({ text }, params) => {
    if (text === "begin" || text === "commit") return { rows: [] };
    if (text.endsWith("for share")) return { rows: [[patient.profileId]] };
    if (text.includes('from "patient_profiles"'))
      return { rows: [[patient.id, patient.subject]] };
    if (text.includes('from "users"'))
      return { rows: [[doctor.id, doctor.subject]] };
    if (text.startsWith("update")) {
      const fields = text.split(" where ")[0];
      assert.doesNotMatch(
        fields ?? "",
        /"care_scope"\s*=|"patient_id"\s*=|"provider_id"\s*=|"assigned_at"\s*=/,
      );
      assert.equal(params.at(-1), status);
      status = String(params[0]);
    }
    return { rows: [storedAssignment(status, scope)] };
  });
  assert.equal(
    (
      await submitAssignmentActivation({
        assignmentId,
        expectedStatus: "PENDING",
      })
    ).status,
    "unclassified",
  );
  scope = "MEDICAL";
  assert.equal(
    (
      await submitAssignmentActivation({
        assignmentId,
        expectedStatus: "PENDING",
      })
    ).status,
    "success",
  );
  assert.equal(
    (
      await submitAssignmentRevocation({
        assignmentId,
        expectedStatus: "PENDING",
      })
    ).status,
    "stale",
  );
  assert.equal(status, "ACTIVE");
  listDirectoryUsers.mock.mockImplementation(async () => {
    throw new Error("target service down");
  });
  const beforeRevocation = listDirectoryUsers.mock.callCount();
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
  assert.equal(listDirectoryUsers.mock.callCount(), beforeRevocation);
  assert.equal(
    (
      await submitAssignmentActivation({
        assignmentId,
        expectedStatus: "PENDING",
      })
    ).status,
    "stale",
  );
});

test("pending cancellation stays available when normal target eligibility is unavailable", async () => {
  await signIn();
  listDirectoryUsers.mock.mockImplementation(async () => {
    throw new Error("target unavailable");
  });
  queryUsers.mock.mockImplementation(async ({ text }, params) => {
    if (text === "begin" || text === "commit") return { rows: [] };
    if (text.startsWith("update"))
      assert.deepEqual(params, ["REVOKED", assignmentId, "PENDING"]);
    return {
      rows: [
        storedAssignment(
          text.startsWith("update") ? "REVOKED" : "PENDING",
          null,
        ),
      ],
    };
  });
  assert.equal(
    (
      await submitAssignmentRevocation({
        assignmentId,
        expectedStatus: "PENDING",
      })
    ).status,
    "success",
  );
  assert.equal(listDirectoryUsers.mock.callCount(), 0);
  assert.match(
    JSON.stringify(audit.mock.calls.map(({ arguments: args }) => args)),
    /"action":"cancel".*"outcome":"success"/,
  );
});

async function renderPage(page: ReturnType<typeof AdminAssignmentsPage>) {
  const stream = await renderToReadableStream(withAppRouter(page));
  await stream.allReady;
  return new Response(stream).text();
}

test("administrator routes stream the authorized directory, form and legacy details", async () => {
  await signIn();
  queryUsers.mock.mockImplementation(async ({ text }) => {
    assert.match(text, /from "care_assignments"/);
    assert.doesNotMatch(text, /diagnosis|glucose|email|cognito_sub/);
    return { rows: [summaries(0, null)] };
  });
  const list = await renderPage(AdminAssignmentsPage());
  assert.match(list, /Care assignments/);
  assert.match(list, /New assignment/);
  assert.match(list, /Professional access blocked/);
  const form = await renderPage(NewAssignmentPage());
  assert.match(form, /Create pending assignment/);
  const details = await renderPage(
    AssignmentDetailsPage({ params: Promise.resolve({ id: assignmentId }) }),
  );
  assert.match(
    details,
    /Professional access is blocked until an approved care scope is established/,
  );
  assert.match(details, /Revoke assignment/);
  assert.doesNotMatch(details, /Reactivate|Activation date/);
});

test("direct non-ADMIN requests to each assignment page return denial before data reads", async () => {
  await signIn("PATIENT");
  for (const page of [
    AdminAssignmentsPage(),
    NewAssignmentPage(),
    AssignmentDetailsPage({ params: Promise.resolve({ id: assignmentId }) }),
  ]) {
    const html = await renderPage(page);
    assert.match(html, /cannot access the application|does not have access/);
    assert.doesNotMatch(
      html,
      /Selected relationship|View details|Revoke assignment/,
    );
  }
  assert.equal(queryUsers.mock.callCount(), 0);
  assert.equal(listDirectoryUsers.mock.callCount(), 0);
});
