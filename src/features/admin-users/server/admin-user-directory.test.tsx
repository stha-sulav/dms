import assert from "node:assert/strict";
import { afterEach, beforeEach, type Mock, mock, test } from "node:test";
import {
  InvalidParameterException,
  NotAuthorizedException,
  TooManyRequestsException,
} from "@aws-sdk/client-cognito-identity-provider";
import { renderToReadableStream } from "react-dom/server";
import AdministratorDashboardPage from "@/app/(dashboard)/admin/dashboard/page";
import AdminUserDetailPage from "@/app/(dashboard)/admin/users/[id]/page";
import AdminUsersPage from "@/app/(dashboard)/admin/users/page";
import { startSession } from "@/features/auth/server/session";
import { epochSeconds } from "@/features/auth/server/session-cookies";
import {
  adminDisableUser,
  adminEnableUser,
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
  refresh,
  requestHeaders,
  signJwt,
  updateUserAttributes,
} from "@/features/auth/server/session-test-setup.mjs";
import { submitProfile } from "@/features/users/server/profile-actions";
import { withAppRouter } from "@/shared/components/route-button-test-support";
import { initialFilters } from "../admin-user-types";
import {
  submitAccountRestoration,
  submitAccountSuspension,
  submitDirectorySearch,
} from "./admin-user-actions";
import { getUserDetail, listUsers } from "./admin-user-directory";
import { directoryReferences } from "./admin-user-reference";

const actorSub = applicationUser.cognitoSub;
const firstSub = "c492308e-7491-4c43-adfe-9d62385f08e1";
const secondSub = "fdc01d89-3763-449b-8bed-a47c3c1cba83";
const sameEmail = "shared@example.test";
const providerError = {
  $metadata: {},
  message: "synthetic-private-provider-detail",
};
const key = "ab".repeat(32);
let queryUsers: typeof import("@/features/auth/server/session-test-setup.mjs").queryUsers;
let audit: Mock<typeof console.info>;

function cognitoUser(sub = firstSub, username = "canonical-one") {
  return {
    Username: username,
    Attributes: [
      { Name: "sub", Value: sub },
      { Name: "name", Value: "Cognito Name" },
      { Name: "email", Value: sameEmail },
      { Name: "email_verified", Value: "false" },
    ],
    Enabled: true,
    UserStatus: "FORCE_CHANGE_PASSWORD" as const,
    UserCreateDate: new Date("2026-01-02T03:04:05Z"),
  };
}

async function signIn(role = "ADMIN", subject = actorSub) {
  const claims = { iss: issuer, exp: epochSeconds() + 300, sub: subject };
  const email = "actor@example.test";
  initiate.mock.mockImplementationOnce(async () => ({
    AuthenticationResult: {
      AccessToken: signJwt({
        ...claims,
        token_use: "access",
        client_id: config.clientId,
        username: "actor-username",
        scope: "aws.cognito.signin.user.admin",
        "cognito:groups": [role],
      }),
      IdToken: signJwt({
        ...claims,
        token_use: "id",
        aud: config.clientId,
        email,
        email_verified: true,
        name: "Synthetic Actor",
      }),
      RefreshToken: "synthetic-refresh-token",
    },
  }));
  getUser.mock.mockImplementation(async () => ({
    Username: "actor-username",
    UserAttributes: [
      { Name: "sub", Value: subject },
      { Name: "name", Value: applicationUser.fullName },
    ],
  }));
  findUserByCognitoSub.mock.mockImplementation(async (sub) =>
    sub === subject ? { ...applicationUser, cognitoSub: subject } : undefined,
  );
  groups(role);
  assert.equal(
    (await startSession({ email, password: "Synthetic-Test123" })).status,
    "authenticated",
  );
}

function groups(role: string) {
  listGroups.mock.mockImplementation(async ({ input }) => ({
    Groups: [
      { GroupName: input.Username === "actor-username" ? role : "PATIENT" },
    ],
  }));
}

async function page(filters = initialFilters, cursor?: string) {
  const result = await listUsers(filters, cursor);
  assert.equal(result.status, "authorized");
  return result.result;
}

beforeEach(async () => {
  audit = mock.method(console, "info", () => {});
  ({ queryUsers } = await import(
    "@/features/auth/server/session-test-setup.mjs"
  ));
  cookieJar.clear();
  requestHeaders.set("origin", "https://example.test");
  process.env.AUTH_SESSION_SECRET = key;
  process.env.COGNITO_USER_POOL_ID = config.userPoolId;
  process.env.COGNITO_CLIENT_ID = config.clientId;
  process.env.COGNITO_CLIENT_SECRET = config.clientSecret;
  process.env.AWS_REGION = "us-east-1";
  for (const fn of [
    adminDisableUser,
    adminEnableUser,
    adminGetUser,
    findUserByCognitoSub,
    getUser,
    initiate,
    listDirectoryUsers,
    listGroups,
    queryUsers,
    refresh,
  ]) {
    fn.mock.restore();
    fn.mock.resetCalls();
  }
  listDirectoryUsers.mock.mockImplementation(async () => ({ Users: [] }));
  queryUsers.mock.mockImplementation(async () => ({ rows: [] }));
});

afterEach(() => audit.mock.restore());

test("Admin provisioning links follow the runtime flag on the directory and dashboard", async (t) => {
  const previous = process.env.PROFESSIONAL_PROVISIONING_ENABLED;
  t.after(() => {
    if (previous === undefined)
      delete process.env.PROFESSIONAL_PROVISIONING_ENABLED;
    else process.env.PROFESSIONAL_PROVISIONING_ENABLED = previous;
  });
  await signIn();
  adminGetUser.mock.mockImplementation(async () => ({
    Username: "actor-username",
    Enabled: true,
    UserAttributes: [{ Name: "sub", Value: actorSub }],
  }));

  for (const enabled of [false, true, false]) {
    process.env.PROFESSIONAL_PROVISIONING_ENABLED = String(enabled);
    const [directory, dashboard] = await renderAdminNavigation();
    if (enabled) {
      assert.match(
        directory,
        /<h1[^>]*>User management<\/h1>[\s\S]*?<a[^>]*href="\/admin\/users\/new"[^>]*>[\s\S]*?Add User<\/a>[\s\S]*?Filter accounts/,
      );
      assert.match(
        dashboard,
        /<section aria-label="Administrator dashboard"[^>]*>[\s\S]*?<a[^>]*href="\/admin\/users\/new"[^>]*>[\s\S]*?Create professional account<\/a>[\s\S]*?<\/section>/,
      );
      for (const markup of [directory, dashboard])
        assert.match(
          markup,
          /<a[^>]*href="\/admin\/users\/provisioning"[^>]*>Unresolved provisioning operations<\/a>/,
        );
    } else {
      assertNoProvisioningLinks(directory, dashboard);
    }
  }
});

test("Admin provisioning links stay hidden for other roles and stale or disabled Admin sessions", async (t) => {
  const previous = process.env.PROFESSIONAL_PROVISIONING_ENABLED;
  t.after(() => {
    if (previous === undefined)
      delete process.env.PROFESSIONAL_PROVISIONING_ENABLED;
    else process.env.PROFESSIONAL_PROVISIONING_ENABLED = previous;
  });
  process.env.PROFESSIONAL_PROVISIONING_ENABLED = "true";

  await signIn("DOCTOR");
  assertNoProvisioningLinks(...(await renderAdminNavigation()));

  cookieJar.clear();
  await signIn();
  groups("DOCTOR");
  assertNoProvisioningLinks(...(await renderAdminNavigation()));

  groups("ADMIN");
  adminGetUser.mock.mockImplementation(async () => ({
    Username: "actor-username",
    Enabled: false,
    UserAttributes: [{ Name: "sub", Value: actorSub }],
  }));
  assertNoProvisioningLinks(...(await renderAdminNavigation()));
});

async function renderAdminNavigation() {
  return Promise.all(
    [
      <AdminUsersPage key="directory" />,
      <AdministratorDashboardPage key="dashboard" />,
    ].map(async (page) => {
      const stream = await renderToReadableStream(withAppRouter(page));
      await stream.allReady;
      return new Response(stream).text();
    }),
  );
}

function assertNoProvisioningLinks(...pages: string[]) {
  for (const page of pages)
    assert.doesNotMatch(page, /href="\/admin\/users\/(new|provisioning)"/);
}

for (const role of ["signed-out", "PATIENT", "DOCTOR", "NUTRITIONIST"]) {
  test(`${role} cannot read directory or account details`, async () => {
    if (role !== "signed-out") await signIn(role);
    const expected = role === "signed-out" ? "unauthenticated" : "forbidden";
    assert.equal((await listUsers(initialFilters)).status, expected);
    assert.equal((await getUserDetail("fixture")).status, expected);
    assert.equal(listDirectoryUsers.mock.callCount(), 0);
    assert.equal(adminGetUser.mock.callCount(), 0);
  });
}

for (const scenario of [
  "disabled",
  "revoked",
  "stale",
  "missing",
  "conflicting",
]) {
  test(`${scenario} administrator cannot read accounts`, async () => {
    await signIn();
    if (scenario === "disabled" || scenario === "revoked") {
      getUser.mock.mockImplementation(async () => {
        throw new NotAuthorizedException({
          ...providerError,
          message: scenario,
        });
      });
    } else {
      const roles =
        scenario === "stale"
          ? ["DOCTOR"]
          : scenario === "missing"
            ? []
            : ["ADMIN", "PATIENT"];
      listGroups.mock.mockImplementation(async () => ({
        Groups: roles.map((GroupName) => ({ GroupName })),
      }));
    }
    const expected =
      scenario === "stale"
        ? "renewable"
        : scenario === "disabled" || scenario === "revoked"
          ? "unauthenticated"
          : "forbidden";
    assert.equal((await listUsers(initialFilters)).status, expected);
    assert.equal((await getUserDetail("fixture")).status, expected);
    assert.equal(listDirectoryUsers.mock.callCount(), 0);
    assert.equal(adminGetUser.mock.callCount(), 0);
  });
}

test("ADMIN sees Cognito-only accounts and joins profiles by subject even when emails match", async () => {
  await signIn();
  listDirectoryUsers.mock.mockImplementation(async () => ({
    Users: [cognitoUser(), cognitoUser(secondSub, "canonical-two")],
  }));
  queryUsers.mock.mockImplementationOnce(async (query, params) => {
    assert.match(query.text, /where .*cognito_sub.* in /i);
    assert.deepEqual(params, [firstSub, secondSub]);
    assert.doesNotMatch(
      query.text,
      /date_of_birth|diabetes_type|height_cm|weight_kg|care_assignments|email/,
    );
    return { rows: [[firstSub, "Application Name", true, true]] };
  });
  const result = await page();
  assert.equal(result.status, "ready");
  const [present, missing] = result.rows;
  assert.equal(present.name, "Application Name");
  assert.equal(present.onboarding, "complete");
  assert.equal(missing.name, "Cognito Name");
  assert.equal(missing.profile, "missing");
  assert.equal(missing.onboarding, "profile-missing");
  assert.equal(present.email, missing.email);
  assert.equal(queryUsers.mock.callCount(), 1);
  assert.equal(adminGetUser.mock.callCount(), 0);
  assert.doesNotMatch(
    JSON.stringify(result),
    /canonical-one|c492308e|diabetes|weight/,
  );
});

test("Admin directory displays the name projected by an Account save", async (t) => {
  process.env.COGNITO_PROFILE_ENABLED = "true";
  t.after(() => {
    delete process.env.COGNITO_PROFILE_ENABLED;
    updateUserAttributes.mock.restore();
  });
  await signIn("PATIENT", firstSub);
  let cognitoName = applicationUser.fullName;
  let databaseName = applicationUser.fullName;
  getUser.mock.mockImplementation(async () => ({
    Username: "actor-username",
    UserAttributes: [
      { Name: "sub", Value: firstSub },
      { Name: "name", Value: cognitoName },
    ],
  }));
  updateUserAttributes.mock.mockImplementation(async ({ input }) => {
    const [attribute] = input.UserAttributes ?? [];
    assert.equal(attribute?.Name, "name");
    assert.ok(attribute.Value);
    cognitoName = attribute.Value;
    return {};
  });
  queryUsers.mock.mockImplementation(async ({ text }, params) => {
    if (/^(begin|commit|rollback|SET LOCAL )/.test(text)) return { rows: [] };
    if (text.endsWith("for update")) {
      assert.deepEqual(params, [applicationUser.id, firstSub]);
      return { rows: [[databaseName]] };
    }
    if (text.startsWith('update "users"')) {
      assert.deepEqual(params, [
        cognitoName,
        applicationUser.id,
        firstSub,
        databaseName,
      ]);
      databaseName = String(params?.[0]);
      return { rows: [[applicationUser.id]] };
    }
    assert.match(text, /where .*cognito_sub.* in /i);
    assert.deepEqual(params, [firstSub]);
    return {
      rows: [[firstSub, databaseName, true, true, applicationUser.id, null]],
    };
  });
  const form = new FormData();
  form.set("fullName", "Synchronized Directory Name");
  assert.equal(
    (await submitProfile(firstSub, { status: "idle" }, form)).status,
    "saved",
  );

  await signIn();
  listDirectoryUsers.mock.mockImplementation(async () => ({
    Users: [cognitoUser()],
  }));
  const stream = await renderToReadableStream(
    withAppRouter(<AdminUsersPage />),
  );
  await stream.allReady;
  const markup = await new Response(stream).text();
  assert.match(markup, /Synchronized Directory Name/);
  assert.doesNotMatch(markup, /Established Patient Name|Cognito Name/);
});

test("profile failure remains distinct and search does not skip potential application names", async () => {
  await signIn();
  listDirectoryUsers.mock.mockImplementation(async () => ({
    Users: [cognitoUser()],
  }));
  queryUsers.mock.mockImplementation(async () => {
    throw new Error("fixture private query");
  });
  const result = await page();
  assert.equal(result.status, "ready");
  assert.equal(result.rows[0]?.profile, "unavailable");
  assert.equal(result.rows[0]?.onboarding, "unavailable");
  assert.equal(
    (await page({ ...initialFilters, search: "saved name" })).status,
    "unavailable",
  );
});

test("missing attributes and malformed or duplicate identities produce safe rows without links", async () => {
  await signIn();
  const user = cognitoUser();
  listDirectoryUsers.mock.mockImplementation(async () => ({
    Users: [
      {},
      { ...user, Attributes: [{ Name: "sub", Value: "malformed" }] },
      {
        ...user,
        Attributes: [...user.Attributes, { Name: "sub", Value: secondSub }],
      },
      { ...user, Attributes: [{ Name: "sub", Value: firstSub }] },
    ],
  }));
  const result = await page();
  assert.equal(result.status, "ready");
  assert.deepEqual(
    result.rows.map(({ role, name, reference }) => [
      role,
      name,
      Boolean(reference),
    ]),
    [
      ["unavailable", null, false],
      ["unavailable", null, false],
      ["unavailable", "Cognito Name", false],
      ["PATIENT", null, true],
    ],
  );
  assert.equal(result.rows[0]?.confirmation, "UNKNOWN");
  assert.equal(result.rows[0]?.enabled, "unavailable");
  assert.equal(result.rows[0]?.emailVerification, "unknown");
});

test("role classification reads every group page and distinguishes missing, conflicting, and unavailable", async () => {
  await signIn();
  const users = ["missing", "conflict", "offline", "doctor"].map(
    (name, index) =>
      cognitoUser(`00000000-0000-4000-8000-00000000000${index}`, name),
  );
  listDirectoryUsers.mock.mockImplementation(async () => ({ Users: users }));
  listGroups.mock.mockImplementation(async ({ input }) => {
    switch (input.Username) {
      case "actor-username":
        return { Groups: [{ GroupName: "ADMIN" }] };
      case "missing":
        return { Groups: [{ GroupName: "outside-dms" }] };
      case "conflict":
        return input.NextToken
          ? { Groups: [{ GroupName: "DOCTOR" }] }
          : {
              Groups: [{ GroupName: "PATIENT" }],
              NextToken: "second-group-page",
            };
      case "offline":
        throw new TooManyRequestsException(providerError);
      default:
        return { Groups: [{ GroupName: "DOCTOR" }] };
    }
  });
  const result = await page();
  assert.equal(result.status, "ready");
  assert.deepEqual(
    result.rows.map(({ role }) => role),
    ["missing", "conflicting", "unavailable", "DOCTOR"],
  );
  assert.equal(
    (await page({ ...initialFilters, role: "issues" })).status,
    "unavailable",
  );
});

test("enabled, suspended, role and authorization-issue filters are applied server-side", async () => {
  await signIn();
  listDirectoryUsers.mock.mockImplementation(async () => ({
    Users: [
      cognitoUser(),
      { ...cognitoUser(secondSub, "canonical-two"), Enabled: false },
    ],
  }));
  listGroups.mock.mockImplementation(async ({ input }) => ({
    Groups:
      input.Username === "canonical-two"
        ? []
        : [
            {
              GroupName:
                input.Username === "actor-username" ? "ADMIN" : "DOCTOR",
            },
          ],
  }));
  const enabled = await page({
    ...initialFilters,
    enabled: "enabled",
    role: "DOCTOR",
  });
  const suspended = await page({
    ...initialFilters,
    enabled: "suspended",
    role: "issues",
  });
  assert.equal(enabled.status, "ready");
  assert.equal(suspended.status, "ready");
  assert.deepEqual(
    enabled.rows.map(({ enabled, role }) => [enabled, role]),
    [["enabled", "DOCTOR"]],
  );
  assert.deepEqual(
    suspended.rows.map(({ enabled, role }) => [enabled, role]),
    [["suspended", "missing"]],
  );
  assert.equal(
    (await listUsers({ ...initialFilters, role: "EDITOR" })).status,
    "invalid-filters",
  );
  assert.equal(
    (await listUsers({ ...initialFilters, enabled: "active" })).status,
    "invalid-filters",
  );
});

test("normalized search finds application names and emails beyond the first provider page", async () => {
  await signIn();
  listDirectoryUsers.mock.mockImplementation(async ({ input }) =>
    input.PaginationToken
      ? { Users: [cognitoUser(secondSub, "canonical-two")] }
      : {
          Users: [
            {
              ...cognitoUser(),
              Attributes: [{ Name: "sub", Value: firstSub }],
            },
          ],
          PaginationToken: "page-two",
        },
  );
  queryUsers.mock.mockImplementation(async () => ({
    rows: [[secondSub, "Saved Display Name", true, false]],
  }));
  for (const search of ["  SAVED display ", " SHARED@EXAMPLE "]) {
    const result = await page({ ...initialFilters, search });
    assert.equal(result.status, "ready");
    assert.deepEqual(
      result.rows.map(({ name }) => name),
      ["Saved Display Name"],
    );
    assert.equal(result.next, null);
  }
  assert.deepEqual(
    listDirectoryUsers.mock.calls.map(
      ({ arguments: [command] }) => command.input.Limit,
    ),
    [20, 19, 20, 19],
  );
});

test("empty and sparse batches keep a continuation until the provider chain is exhausted", async () => {
  await signIn();
  listDirectoryUsers.mock.mockImplementation(async ({ input }) => {
    const index = Number(input.PaginationToken?.split("-")[1] ?? 0);
    return {
      Users: index === 4 ? [cognitoUser()] : [],
      PaginationToken: index < 8 ? `private-${index + 1}` : undefined,
    };
  });
  const first = await page();
  assert.equal(first.status, "ready");
  assert.equal(first.rows.length, 0);
  assert.ok(first.next);
  assert.equal(listDirectoryUsers.mock.callCount(), 4);
  const second = await page(initialFilters, first.next);
  assert.equal(second.status, "ready");
  assert.equal(second.rows.length, 1);
  assert.ok(second.next);
  const last = await page(initialFilters, second.next);
  assert.deepEqual(last, { status: "ready", rows: [], next: null });
});

test("cursor rejects tampering, actor changes, filter changes, and malformed provider tokens", async () => {
  await signIn();
  listDirectoryUsers.mock.mockImplementation(async ({ input }) => ({
    Users: Array.from({ length: input.Limit ?? 0 }, () => ({})),
    PaginationToken: "private-provider-token",
  }));
  const first = await page();
  assert.equal(first.status, "ready");
  assert.ok(first.next);
  assert.doesNotMatch(
    Buffer.from(first.next, "base64url").toString(),
    /private-provider-token/,
  );
  const tampered = `${first.next[0] === "A" ? "B" : "A"}${first.next.slice(1)}`;
  assert.equal((await page(initialFilters, tampered)).status, "invalid-cursor");
  assert.equal(
    (await page({ ...initialFilters, search: "different" }, first.next)).status,
    "invalid-cursor",
  );
  listDirectoryUsers.mock.mockImplementationOnce(async () => {
    throw new InvalidParameterException(providerError);
  });
  assert.equal(
    (await page(initialFilters, first.next)).status,
    "invalid-cursor",
  );
  await signIn("ADMIN", secondSub);
  assert.equal(
    (await page(initialFilters, first.next)).status,
    "invalid-cursor",
  );
  assert.equal(listDirectoryUsers.mock.callCount(), 2);
});

test("cursor expiration and pool binding are enforced by authenticated encryption", () => {
  const context = {
    key: Buffer.from(key, "hex"),
    actor: actorSub,
    pool: config.userPoolId,
  };
  const time = mock.method(Date, "now", () => 1_000);
  try {
    const refs = directoryReferences(context);
    const cursor = refs.sealCursor(
      { token: "private-token", recent: [] },
      "filters",
    );
    assert.ok(refs.openCursor(cursor, "filters"));
    assert.equal(
      directoryReferences({ ...context, pool: "other-pool" }).openCursor(
        cursor,
        "filters",
      ),
      undefined,
    );
    time.mock.mockImplementation(() => 601_000);
    assert.equal(refs.openCursor(cursor, "filters"), undefined);
  } finally {
    time.mock.restore();
  }
});

test("retry after a temporary AWS failure keeps the original continuation position", async () => {
  await signIn();
  listDirectoryUsers.mock.mockImplementation(async ({ input }) => {
    if (input.PaginationToken === "resume-page")
      return { Users: [cognitoUser()] };
    return {
      Users: Array.from({ length: input.Limit ?? 0 }, () => ({})),
      PaginationToken: "resume-page",
    };
  });
  const first = await page();
  assert.equal(first.status, "ready");
  assert.ok(first.next);
  listDirectoryUsers.mock.mockImplementationOnce(async () => {
    throw new TooManyRequestsException(providerError);
  });
  const retryForm = new FormData();
  retryForm.set("search", "");
  retryForm.set("role", "all");
  retryForm.set("enabled", "all");
  retryForm.set("cursor", first.next);
  const failed = await submitDirectorySearch(null, retryForm);
  assert.equal(failed.status, "authorized");
  assert.equal(failed.result.status, "unavailable");
  assert.equal(failed.cursor, first.next);
  const retried = await submitDirectorySearch(null, retryForm);
  assert.equal(retried.status, "authorized");
  assert.equal(retried.result.status, "ready");
  assert.equal(retried.result.rows[0]?.name, "Cognito Name");
  assert.equal(retried.result.next, null);
  assert.deepEqual(
    listDirectoryUsers.mock.calls.map(
      ({ arguments: [command] }) => command.input.PaginationToken,
    ),
    [undefined, "resume-page", "resume-page"],
  );
});

test("provider stalls, repeats, throttling, and credential expiry produce safe retryable failures", async () => {
  await signIn();
  const warn = mock.method(console, "warn", () => {});
  try {
    listDirectoryUsers.mock.mockImplementation(async () => ({
      Users: [],
      PaginationToken: "repeated",
    }));
    for (const error of [
      null,
      new TooManyRequestsException(providerError),
      ...["ExpiredTokenException", "TimeoutError", "AccessDeniedException"].map(
        (name) => Object.assign(new Error(providerError.message), { name }),
      ),
    ]) {
      if (error)
        listDirectoryUsers.mock.mockImplementationOnce(async () => {
          throw error;
        });
      const result = await page();
      assert.equal(result.status, "unavailable");
      assert.equal(result.reason, "accounts");
      assert.ok(result.incident);
      assert.doesNotMatch(
        JSON.stringify(result),
        /private-provider-detail|repeated/,
      );
    }
    assert.deepEqual(
      warn.mock.calls.map(({ arguments: args }) => args[1]?.code),
      ["repeated-token", "throttled", "credentials", "timeout", "denied"],
    );
  } finally {
    warn.mock.restore();
  }
});

test("at most twenty candidates and four concurrent group reads per batch", async () => {
  await signIn();
  listDirectoryUsers.mock.mockImplementation(async ({ input }) => ({
    Users: Array.from({ length: input.Limit ?? 0 }, (_, index) =>
      cognitoUser(
        `00000000-0000-4000-8000-${index.toString().padStart(12, "0")}`,
        `canonical-${index}`,
      ),
    ),
    PaginationToken: "next-batch",
  }));
  let active = 0;
  let peak = 0;
  listGroups.mock.mockImplementation(async ({ input }) => {
    if (input.Username === "actor-username")
      return { Groups: [{ GroupName: "ADMIN" }] };
    active++;
    peak = Math.max(peak, active);
    await new Promise<void>((resolve) => setImmediate(resolve));
    active--;
    return { Groups: [{ GroupName: "PATIENT" }] };
  });
  const result = await page();
  assert.equal(result.status, "ready");
  assert.equal(result.rows.length, 20);
  assert.equal(peak, 4);
  assert.equal(listDirectoryUsers.mock.callCount(), 1);
  assert.equal(queryUsers.mock.callCount(), 1);
});

test("details read a fresh canonical username, verify subject binding, and omit clinical fields", async () => {
  await signIn();
  listDirectoryUsers.mock.mockImplementation(async () => ({
    Users: [cognitoUser()],
  }));
  const result = await page();
  assert.equal(result.status, "ready");
  const reference = result.rows[0]?.reference;
  assert.ok(reference);
  adminGetUser.mock.mockImplementation(async ({ input }) => {
    assert.equal(input.Username, "canonical-one");
    return {
      ...cognitoUser(),
      Enabled: false,
      UserAttributes: cognitoUser().Attributes,
    };
  });
  const detail = await getUserDetail(reference);
  assert.equal(detail.status, "ready");
  assert.equal(detail.account.enabled, "suspended");
  assert.equal(detail.account.confirmation, "FORCE_CHANGE_PASSWORD");
  assert.equal(detail.account.emailVerification, "unverified");
  assert.doesNotMatch(
    JSON.stringify(detail),
    /diabetes|c492308e|canonical-one/,
  );
  assert.equal((await getUserDetail("invalid")).status, "not-found");
  adminGetUser.mock.mockImplementationOnce(async () => ({
    ...cognitoUser(),
    UserAttributes: [{ Name: "sub", Value: secondSub }],
  }));
  assert.equal((await getUserDetail(reference)).status, "not-found");
  assert.equal(adminGetUser.mock.callCount(), 2);
});

test("directory action stays authorized and account mutations appear only on details", async () => {
  const form = new FormData();
  form.set("search", "");
  form.set("role", "all");
  form.set("enabled", "all");
  assert.equal(
    (await submitDirectorySearch(null, form)).status,
    "unauthenticated",
  );
  await signIn();
  listDirectoryUsers.mock.mockImplementation(async () => ({
    Users: [cognitoUser()],
  }));
  const action = await submitDirectorySearch(null, form);
  assert.equal(action.status, "authorized");
  assert.equal(action.result.status, "ready");
  const reference = action.result.rows[0]?.reference;
  assert.ok(reference);
  adminGetUser.mock.mockImplementation(async () => ({
    ...cognitoUser(),
    UserAttributes: cognitoUser().Attributes,
  }));
  const listStream = await renderToReadableStream(
    withAppRouter(<AdminUsersPage />),
  );
  await listStream.allReady;
  const list = await new Response(listStream).text();
  const details = await renderDetails(reference);
  for (const markup of [list, details]) {
    assert.match(markup, /Cognito Name|shared@example.test/);
    assert.doesNotMatch(
      markup,
      /Create professional account|Delete account|Diabetes type|Date of birth/,
    );
  }
  assert.doesNotMatch(list, /Suspend account|Restore account/);
  assert.match(details, /Suspend account/);
  assert.doesNotMatch(details, /Restore account/);
  requestHeaders.delete("origin");
  assert.equal((await submitDirectorySearch(null, form)).status, "forbidden");
});

async function renderDetails(reference: string) {
  const stream = await renderToReadableStream(
    withAppRouter(
      <AdminUserDetailPage params={Promise.resolve({ id: reference })} />,
    ),
  );
  await stream.allReady;
  return new Response(stream).text();
}

const snapshotDate = "2026-01-02T03:04:05.000Z";
const changedDate = "2026-01-02T03:05:00.000Z";

function accessRequest(
  enabled: "enabled" | "suspended" = "enabled",
  actor = actorSub,
  identity = { sub: firstSub, username: "canonical-one" },
) {
  const refs = directoryReferences({
    key: Buffer.from(key, "hex"),
    actor,
    pool: config.userPoolId,
  });
  const reference = refs.sealAccount(identity);
  const expectedState = refs.sealAccess(
    { enabled, role: "PATIENT", updatedAt: snapshotDate },
    reference,
  );
  return { reference, expectedState };
}

function mockAccountAccess({ enabled = true, getActor = () => actorSub } = {}) {
  const queries: string[] = [];
  let date = snapshotDate;
  let lockAvailable = true;
  adminGetUser.mock.mockImplementation(async ({ input }) => {
    const isActor = input.Username === "actor-username";
    const user = isActor
      ? cognitoUser(getActor(), "actor-username")
      : cognitoUser();
    return {
      ...user,
      UserAttributes: user.Attributes,
      Enabled: isActor || enabled,
      UserLastModifiedDate: new Date(date),
    };
  });
  queryUsers.mock.mockImplementation(async (query, params) => {
    const sql = query.text;
    queries.push(sql);
    if (sql.includes("pg_try_advisory_xact_lock")) {
      assert.deepEqual(params, [
        JSON.stringify(["admin-account-access", config.userPoolId, firstSub]),
      ]);
      return { rows: [{ acquired: lockAvailable }] };
    }
    assert.match(
      sql,
      /^(begin|commit|rollback|SET LOCAL (statement_timeout|idle_in_transaction_session_timeout)|select "users")/,
    );
    return { rows: [] };
  });
  function setEnabled(value: boolean) {
    enabled = value;
    date = changedDate;
  }
  for (const [command, value] of [
    [adminDisableUser, false],
    [adminEnableUser, true],
  ] as const) {
    command.mock.mockImplementation(
      async ({
        input,
      }: {
        input: { Username?: string; UserPoolId?: string };
      }) => {
        assert.deepEqual(input, {
          Username: "canonical-one",
          UserPoolId: config.userPoolId,
        });
        setEnabled(value);
      },
    );
  }
  return {
    setEnabled,
    queries,
    lockAvailable: (value: boolean) => {
      lockAvailable = value;
    },
  };
}

function assertNoAccountWrites() {
  assert.equal(adminDisableUser.mock.callCount(), 0);
  assert.equal(adminEnableUser.mock.callCount(), 0);
}

for (const path of ["suspend", "restore"] as const) {
  test(`ADMIN can ${path} an eligible target, verify state, and render refreshed details`, async () => {
    await signIn();
    const { queries } = mockAccountAccess({ enabled: path === "suspend" });
    const request = accessRequest(path === "suspend" ? "enabled" : "suspended");
    const submit =
      path === "suspend" ? submitAccountSuspension : submitAccountRestoration;
    const before = await getUserDetail(request.reference);
    assert.equal(before.status, "ready");
    assert.equal(before.accessControl.status, "eligible");
    const result = await submit({
      reference: request.reference,
      expectedState: before.accessControl.expectedState,
    });
    assert.equal(result.status, "success");
    assert.equal(result.enabled, path === "suspend" ? "suspended" : "enabled");
    assert.equal(refresh.mock.callCount(), 1);
    const after = await getUserDetail(request.reference);
    assert.equal(after.status, "ready");
    assert.equal(after.account.enabled, result.enabled);
    assert.equal(after.account.role, before.account.role);
    assert.equal(after.account.confirmation, before.account.confirmation);
    assert.equal(
      after.account.emailVerification,
      before.account.emailVerification,
    );
    assert.ok(queries.some((sql) => sql.includes("pg_try_advisory_xact_lock")));
    assert.ok(
      queries.every((sql) => !/\b(insert|update|delete|truncate)\b/i.test(sql)),
    );
    const expected = path === "suspend" ? adminDisableUser : adminEnableUser;
    const unexpected = path === "suspend" ? adminEnableUser : adminDisableUser;
    assert.equal(expected.mock.callCount(), 1);
    assert.equal(unexpected.mock.callCount(), 0);
    const markup = await renderDetails(request.reference);
    assert.match(
      markup,
      path === "suspend" ? /Restore account/ : /Suspend account/,
    );
    assert.doesNotMatch(markup, /Confirm suspension|Confirm restoration/);
    assert.equal(expected.mock.callCount(), 1);
    const event = audit.mock.calls[0]?.arguments[1];
    assert.deepEqual(event, {
      operation: path,
      actor: actorSub,
      target: firstSub,
      timestamp: event.timestamp,
      operationId: result.operationId,
      outcome: "success",
      code: "none",
    });
    assert.match(result.operationId, /^[a-f0-9-]{36}$/);
    assert.ok(Number.isFinite(Date.parse(event.timestamp)));
  });
}

for (const role of ["signed-out", "PATIENT", "DOCTOR", "NUTRITIONIST"]) {
  test(`${role} cannot mutate account access`, async () => {
    if (role !== "signed-out") await signIn(role);
    assert.equal(
      (await submitAccountSuspension(accessRequest())).status,
      "denied",
    );
    assert.equal(
      (await submitAccountRestoration(accessRequest("suspended"))).status,
      "denied",
    );
    assertNoAccountWrites();
    assert.equal(adminGetUser.mock.callCount(), 0);
  });
}

for (const scenario of [
  "disabled",
  "revoked",
  "stale",
  "missing",
  "conflicting",
]) {
  test(`${scenario} administrator session cannot change access`, async () => {
    await signIn();
    if (scenario === "disabled" || scenario === "revoked") {
      getUser.mock.mockImplementation(async () => {
        throw new NotAuthorizedException(providerError);
      });
    } else {
      const roles =
        scenario === "stale"
          ? ["DOCTOR"]
          : scenario === "missing"
            ? []
            : ["ADMIN", "DOCTOR"];
      listGroups.mock.mockImplementation(async () => ({
        Groups: roles.map((GroupName) => ({ GroupName })),
      }));
    }
    assert.equal(
      (await submitAccountSuspension(accessRequest())).status,
      "denied",
    );
    assertNoAccountWrites();
  });
}

test("mutation checks actor enablement independently of a still-accepted access token", async () => {
  await signIn();
  mockAccountAccess();
  adminGetUser.mock.mockImplementation(async ({ input }) => {
    const isActor = input.Username === "actor-username";
    const user = isActor
      ? cognitoUser(actorSub, "actor-username")
      : cognitoUser();
    return { ...user, UserAttributes: user.Attributes, Enabled: !isActor };
  });
  const result = await submitAccountSuspension(accessRequest());
  assert.equal(result.status, "denied");
  assertNoAccountWrites();
  assert.ok(
    adminGetUser.mock.calls.some(
      ({ arguments: [command] }) => command.input.Username === "actor-username",
    ),
  );
});

test("invalid origin, arbitrary role or operation fields, and arbitrary identifiers issue no writes", async () => {
  await signIn();
  requestHeaders.set("origin", "null");
  assert.equal(
    (await submitAccountSuspension(accessRequest())).status,
    "denied",
  );
  requestHeaders.set("origin", "https://example.test");
  for (const extra of [
    { role: "ADMIN" },
    { operation: "delete" },
    { username: "canonical-one" },
  ]) {
    assert.equal(
      (await submitAccountSuspension({ ...accessRequest(), ...extra })).status,
      "denied",
    );
  }
  assert.equal(
    (
      await submitAccountSuspension({
        reference: firstSub,
        expectedState: "enabled",
      })
    ).status,
    "invalid-reference",
  );
  assertNoAccountWrites();
  assert.equal(adminGetUser.mock.callCount(), 0);
});

test("expired, altered, actor-substituted, and swapped account references cannot mutate", async () => {
  const time = mock.method(Date, "now", () => 1_000);
  let expired: ReturnType<typeof accessRequest>;
  try {
    expired = accessRequest();
  } finally {
    time.mock.restore();
  }
  await signIn();
  const valid = accessRequest();
  const altered = (token: string) =>
    (token.startsWith("A") ? "B" : "A") + token.slice(1);
  for (const request of [
    expired,
    { ...valid, reference: altered(valid.reference) },
    { ...valid, expectedState: altered(valid.expectedState) },
    { ...valid, expectedState: accessRequest().expectedState },
    accessRequest("enabled", secondSub),
  ]) {
    assert.equal(
      (await submitAccountSuspension(request)).status,
      "invalid-reference",
    );
  }
  assertNoAccountWrites();
  assert.equal(adminGetUser.mock.callCount(), 0);
});

for (const mismatch of ["subject", "username", "ambiguous"]) {
  test(`fresh target ${mismatch} mismatch prevents the mutation`, async () => {
    await signIn();
    adminGetUser.mock.mockImplementation(async () => {
      const user = cognitoUser(
        mismatch === "subject" ? secondSub : firstSub,
        mismatch === "username" ? "different-username" : "canonical-one",
      );
      return {
        ...user,
        UserAttributes:
          mismatch === "ambiguous"
            ? [...user.Attributes, { Name: "sub", Value: secondSub }]
            : user.Attributes,
      };
    });
    assert.equal(
      (await submitAccountSuspension(accessRequest())).status,
      "invalid-reference",
    );
    assertNoAccountWrites();
  });
}

test("ADMIN cannot suspend or restore their own account", async () => {
  await signIn();
  const identity = { sub: actorSub, username: "actor-username" };
  assert.equal(
    (
      await submitAccountSuspension(
        accessRequest("enabled", actorSub, identity),
      )
    ).status,
    "denied",
  );
  assert.equal(
    (
      await submitAccountRestoration(
        accessRequest("suspended", actorSub, identity),
      )
    ).status,
    "denied",
  );
  assertNoAccountWrites();
});

for (const [label, roles, status] of [
  ["other administrator", ["ADMIN"], "denied"],
  ["ADMIN on the second group page", ["PATIENT", "ADMIN"], "denied"],
  ["missing role", ["unrelated"], "denied"],
  ["conflicting roles", ["DOCTOR", "NUTRITIONIST"], "denied"],
  ["group lookup failure", null, "unavailable"],
] as const) {
  test(`${label} cannot be managed and has no mutation controls`, async () => {
    await signIn();
    mockAccountAccess();
    listGroups.mock.mockImplementation(async ({ input }) => {
      if (input.Username === "actor-username")
        return { Groups: [{ GroupName: "ADMIN" }] };
      if (!roles) throw new TooManyRequestsException(providerError);
      if (roles.length === 2 && !input.NextToken)
        return { Groups: [{ GroupName: roles[0] }], NextToken: "another-page" };
      return { Groups: [{ GroupName: roles.at(-1) }] };
    });
    const request = accessRequest();
    assert.equal((await submitAccountSuspension(request)).status, status);
    assert.equal((await submitAccountRestoration(request)).status, status);
    const markup = await renderDetails(request.reference);
    assert.match(markup, /Account access/);
    assert.doesNotMatch(markup, /Suspend account|Restore account/);
    assertNoAccountWrites();
    assert.equal(audit.mock.calls[0]?.arguments[1].target, firstSub);
  });
}

test("missing target enablement blocks changes", async () => {
  await signIn();
  adminGetUser.mock.mockImplementation(async () => ({
    ...cognitoUser(),
    UserAttributes: cognitoUser().Attributes,
    Enabled: undefined,
  }));
  assert.equal(
    (await submitAccountSuspension(accessRequest())).status,
    "unavailable",
  );
  assertNoAccountWrites();
});

test("already suspended or enabled returns a verified no-op", async () => {
  await signIn();
  mockAccountAccess({ enabled: false });
  const suspended = await submitAccountSuspension(accessRequest());
  assert.equal(suspended.status, "no-op");
  mockAccountAccess();
  const restored = await submitAccountRestoration(accessRequest("suspended"));
  assert.equal(restored.status, "no-op");
  assert.deepEqual(
    audit.mock.calls.map(({ arguments: args }) => args[1].outcome),
    ["no-op", "no-op"],
  );
  assertNoAccountWrites();
});

test("stale opposite state, role, or provider revision rejects the write", async () => {
  await signIn();
  const { setEnabled } = mockAccountAccess();
  assert.equal(
    (await submitAccountSuspension(accessRequest("suspended"))).status,
    "stale",
  );
  setEnabled(false);
  setEnabled(true);
  assert.equal(
    (await submitAccountSuspension(accessRequest())).status,
    "stale",
  );
  mockAccountAccess();
  listGroups.mock.mockImplementation(async ({ input }) => ({
    Groups: [
      { GroupName: input.Username === "actor-username" ? "ADMIN" : "DOCTOR" },
    ],
  }));
  assert.equal(
    (await submitAccountSuspension(accessRequest())).status,
    "stale",
  );
  assertNoAccountWrites();
});

test("target eligibility is checked again after taking the lock", async () => {
  await signIn();
  const { queries } = mockAccountAccess();
  listGroups.mock.mockImplementation(async ({ input }) => ({
    Groups: [
      {
        GroupName:
          input.Username === "actor-username" ||
          queries.some((sql) => sql.includes("pg_try_advisory"))
            ? "ADMIN"
            : "PATIENT",
      },
    ],
  }));
  assert.equal(
    (await submitAccountSuspension(accessRequest())).status,
    "denied",
  );
  assertNoAccountWrites();
});

test(
  "duplicate suspension and concurrent opposing operation cannot race the original write",
  { timeout: 5000 },
  async () => {
    await signIn();
    let actor = actorSub;
    const provider = mockAccountAccess({ getActor: () => actor });
    const dispatched = Promise.withResolvers<void>();
    const finish = Promise.withResolvers<void>();
    adminDisableUser.mock.mockImplementationOnce(async () => {
      provider.lockAvailable(false);
      dispatched.resolve();
      await finish.promise;
      provider.setEnabled(false);
    });
    const request = accessRequest();
    const pending = submitAccountSuspension(request);
    await dispatched.promise;
    try {
      assert.equal((await submitAccountSuspension(request)).status, "busy");
      await signIn("ADMIN", secondSub);
      // The second administrator has a separately scoped reference for the same target.
      actor = secondSub;
      assert.equal(
        (await submitAccountRestoration(accessRequest("suspended", secondSub)))
          .status,
        "busy",
      );
      assert.equal(adminDisableUser.mock.callCount(), 1);
      assert.equal(adminEnableUser.mock.callCount(), 0);
    } finally {
      finish.resolve();
    }
    assert.equal((await pending).status, "success");
  },
);

test("submission replay after a verified mutation remains a no-op", async () => {
  await signIn();
  mockAccountAccess();
  const request = accessRequest();
  assert.equal((await submitAccountSuspension(request)).status, "success");
  assert.equal((await submitAccountSuspension(request)).status, "no-op");
  assert.equal(adminDisableUser.mock.callCount(), 1);
});

for (const [name, status, code] of [
  ["ExpiredTokenException", "unavailable", "credentials"],
  ["TooManyRequestsException", "unavailable", "throttled"],
  ["AccessDeniedException", "failed", "denied"],
] as const) {
  test(`${name} is sanitized and the application can re-evaluate a later request`, async () => {
    await signIn();
    mockAccountAccess();
    adminDisableUser.mock.mockImplementationOnce(async () => {
      throw Object.assign(new Error(providerError.message), { name });
    });
    const request = accessRequest();
    const result = await submitAccountSuspension(request);
    assert.equal(result.status, status);
    assert.equal(refresh.mock.callCount(), 0);
    assert.equal(adminDisableUser.mock.callCount(), 1);
    const event = audit.mock.calls[0]?.arguments[1];
    assert.equal(event.code, code);
    assert.equal(event.operationId, result.operationId);
    assert.doesNotMatch(
      JSON.stringify([result, event]),
      /private-provider-detail|example\.test|refresh-token|Synthetic Actor|diabetes|credentials.*value/,
    );
    assert.equal((await submitAccountSuspension(request)).status, "success");
    assert.equal(adminDisableUser.mock.callCount(), 2);
  });
}

for (const committed of [true, false]) {
  test(`ambiguous timeout is reconciled with a read when provider committed=${committed}`, async () => {
    await signIn();
    const provider = mockAccountAccess();
    adminDisableUser.mock.mockImplementationOnce(async () => {
      if (committed) provider.setEnabled(false);
      throw Object.assign(new Error(providerError.message), {
        name: "TimeoutError",
      });
    });
    const result = await submitAccountSuspension(accessRequest());
    assert.equal(result.status, committed ? "success" : "unconfirmed");
    assert.equal(adminDisableUser.mock.callCount(), 1);
    assert.equal(adminGetUser.mock.callCount(), 4);
    assert.equal(audit.mock.calls[0]?.arguments[1].code, "timeout");
  });
}

for (const confirmation of ["lookup-failed", "unexpected-state"]) {
  test(`acknowledged write with ${confirmation} remains unconfirmed`, async () => {
    await signIn();
    mockAccountAccess();
    adminDisableUser.mock.mockImplementationOnce(async () => {
      if (confirmation === "lookup-failed")
        adminGetUser.mock.mockImplementationOnce(async () => {
          throw new TooManyRequestsException(providerError);
        });
    });
    const result = await submitAccountSuspension(accessRequest());
    assert.equal(result.status, "unconfirmed");
    assert.equal("enabled" in result, false);
    assert.equal(refresh.mock.callCount(), 1);
    assert.equal(audit.mock.calls[0]?.arguments[1].outcome, "unconfirmed");
    assert.equal(adminDisableUser.mock.callCount(), 1);
  });
}

test("unavailable coordination fails closed before any account write", async () => {
  await signIn();
  mockAccountAccess();
  queryUsers.mock.mockImplementation(async () => {
    throw new Error("synthetic-private-db");
  });
  assert.equal(
    (await submitAccountSuspension(accessRequest())).status,
    "unavailable",
  );
  assert.equal(audit.mock.calls[0]?.arguments[1].code, "coordination-failed");
  assert.doesNotMatch(
    JSON.stringify(audit.mock.calls[0]?.arguments),
    /synthetic-private-db/,
  );
  assertNoAccountWrites();
});
