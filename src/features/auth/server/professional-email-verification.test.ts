import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import type { cookies as nextCookies } from "next/headers";
import { getProfessionalCognito } from "@/features/admin-users/server/cognito-admin";
import {
  getProfessionalOperation,
  type ProvisioningOperation,
} from "@/features/admin-users/server/professional-provisioning-repository";
import { manageProfessionalVerification } from "./professional-email-verification";
import {
  openVerificationTokens,
  sealVerificationTokens,
} from "./professional-verification-context";
import { completePasswordChallenge, startSession } from "./session";
import { cookieName, epochSeconds } from "./session-cookies";
import {
  adminGetUser,
  applicationUser,
  config,
  cookieJar,
  cookies,
  createProfile,
  getUser,
  initiate,
  issuer,
  listGroups,
  requestProfessionalCode,
  respond,
  revoke,
  signJwt,
  verifyProfessionalCode,
} from "./session-test-setup.mjs";

const id = "13f629c0-e44d-49f7-a74f-80d98cdf85b9";
const sub = applicationUser.cognitoSub;
const username = "professional-canonical-username";
const email = "professional@example.test";
const key = Buffer.alloc(32, 13);
const timestamp = new Date("2026-01-01");
const record: ProvisioningOperation = {
  id,
  userPoolId: config.userPoolId,
  cognitoSub: sub,
  cognitoUsername: username,
  normalizedEmail: email,
  requestedRole: "DOCTOR",
  requestedBy: applicationUser.id,
  requestedFullName: null,
  stage: "INVITATION_ACCEPTED",
  reviewRequired: null,
  pendingWrite: null,
  claimId: null,
  claimExpiresAt: null,
  lastErrorCode: null,
  lastInvitationAttemptAt: timestamp,
  completedAt: timestamp,
  createdAt: timestamp,
  updatedAt: timestamp,
};
const operationColumns = {
  id,
  user_pool_id: record.userPoolId,
  cognito_sub: sub,
  cognito_username: username,
  normalized_email: email,
  requested_role: record.requestedRole,
  requested_by: record.requestedBy,
  requested_full_name: null,
  stage: record.stage,
  review_required_at: null,
  pending_write: null,
  claim_id: null,
  claim_expires_at: null,
  last_error_code: null,
  last_invitation_attempt_at: timestamp.toISOString(),
  completed_at: timestamp.toISOString(),
  created_at: timestamp.toISOString(),
  updated_at: timestamp.toISOString(),
};
let context: Record<string, unknown>;
let verified: boolean;
let enabled: boolean;
let marker: string | undefined;
let groups: string[];
let accountEmail: string;
let queryUsers: typeof import("./session-test-setup.mjs").queryUsers;

function tokens(accessClaims = {}, idClaims = {}, wrongKey = false) {
  const claims = { iss: issuer, sub, exp: epochSeconds() + 280 };
  return {
    AccessToken: signJwt(
      {
        ...claims,
        client_id: config.clientId,
        token_use: "access",
        username,
        scope: "aws.cognito.signin.user.admin",
        "cognito:groups": ["DOCTOR"],
        ...accessClaims,
      },
      wrongKey,
    ),
    IdToken: signJwt({
      ...claims,
      aud: config.clientId,
      token_use: "id",
      email,
      name: "Synthetic Professional",
      email_verified: false,
      "cognito:username": username,
      ...idClaims,
    }),
    RefreshToken: "synthetic-restricted-refresh-token",
  };
}

async function signIn(AuthenticationResult = tokens()) {
  initiate.mock.mockImplementationOnce(async () => ({ AuthenticationResult }));
  return startSession({ email, password: "Synthetic-Password123" });
}

const store = async () =>
  (await cookies()) as unknown as Awaited<ReturnType<typeof nextCookies>>;

function columns(sql: string, row: Record<string, unknown>) {
  const clause =
    sql.match(/select (.+?) from /i)?.[1] ??
    sql.split(" returning ").at(-1) ??
    "";
  return Array.from(
    clause.matchAll(/"([^"]+)"/g),
    ([, field]) => row[field ?? ""] ?? null,
  );
}

beforeEach(async () => {
  ({ queryUsers } = await import("./session-test-setup.mjs"));
  cookieJar.clear();
  process.env.PROFESSIONAL_PROVISIONING_ENABLED = "true";
  process.env.AUTH_SESSION_SECRET = key.toString("hex");
  process.env.COGNITO_USER_POOL_ID = config.userPoolId;
  process.env.COGNITO_CLIENT_ID = config.clientId;
  process.env.COGNITO_CLIENT_SECRET = config.clientSecret;
  process.env.AWS_REGION = "us-east-1";
  for (const spy of [
    adminGetUser,
    getUser,
    listGroups,
    requestProfessionalCode,
    verifyProfessionalCode,
    revoke,
    createProfile,
    queryUsers,
  ]) {
    spy.mock.restore();
    spy.mock.resetCalls();
  }
  context = {};
  verified = false;
  enabled = true;
  marker = id;
  groups = ["DOCTOR"];
  accountEmail = email;
  getUser.mock.mockImplementation(async () => ({
    Username: username,
    UserAttributes: [{ Name: "sub", Value: sub }],
  }));
  listGroups.mock.mockImplementation(async () => ({
    Groups: groups.map((GroupName) => ({ GroupName })),
  }));
  adminGetUser.mock.mockImplementation(async () => ({
    Username: username,
    Enabled: enabled,
    UserStatus: "CONFIRMED",
    UserAttributes: [
      { Name: "sub", Value: sub },
      { Name: "email", Value: accountEmail },
      { Name: "email_verified", Value: String(verified) },
      ...(marker
        ? [{ Name: "custom:dms_provisioning_ref", Value: marker }]
        : []),
    ],
  }));
  queryUsers.mock.mockImplementation(async ({ text }, params) => {
    if (/^(begin|commit|rollback|SET LOCAL)/i.test(text)) return { rows: [] };
    if (text.includes('from "professional_provisioning_operations"'))
      return {
        rows: params.includes(id) ? [columns(text, operationColumns)] : [],
      };
    if (text.startsWith('insert into "professional_verification_contexts"')) {
      const [operationId, digest, ciphertext, expiry] = params;
      context = {
        ...context,
        id: operationId,
        handle_digest: digest,
        encrypted_tokens: ciphertext,
        expires_at: expiry,
      };
      return { rows: [] };
    }
    if (
      text.startsWith("select") &&
      text.includes('from "professional_verification_contexts"')
    ) {
      const active =
        context.handle_digest === params[0] &&
        (!text.includes("clock_timestamp") ||
          Date.parse(String(context.expires_at)) > Date.now());
      return { rows: active ? [columns(text, context)] : [] };
    }
    if (text.startsWith('update "professional_verification_contexts"')) {
      if (text.includes('set "handle_digest"')) {
        context.handle_digest = null;
        context.encrypted_tokens = null;
        return { rows: [] };
      }
      const stamp = text.includes('set "last_code_attempt_at"')
        ? "last_code_attempt_at"
        : "last_verify_attempt_at";
      const cooldown = stamp === "last_code_attempt_at" ? 60_000 : 5_000;
      const active =
        context.handle_digest === params[0] &&
        Date.parse(String(context.expires_at)) > Date.now();
      if (!active || Date.now() - Date.parse(String(context[stamp])) < cooldown)
        return { rows: [] };
      context[stamp] = new Date().toISOString();
      return { rows: [[id]] };
    }
    throw new Error(`Unexpected fixture SQL shape: ${text}`);
  });
});

test("password challenge completion enters only the restricted verification flow", async () => {
  const account = await getProfessionalCognito()?.read(username);
  assert.equal(account?.identity?.sub, sub);
  assert.equal(account?.reference, id);
  assert.equal(account?.confirmation, "CONFIRMED");
  assert.equal((await getProfessionalOperation(config.userPoolId, id))?.id, id);
  respond.mock.mockImplementationOnce(async () => ({
    AuthenticationResult: tokens(),
  }));
  const result = await completePasswordChallenge(
    {
      type: "NEW_PASSWORD_REQUIRED",
      username,
      session: "synthetic-password-challenge",
      requiresFullName: false,
      hasUnsupportedRequiredAttributes: false,
      expiresAt: epochSeconds() + 30,
    },
    {
      password: "Synthetic-Password123!",
      confirmPassword: "Synthetic-Password123!",
    },
    await store(),
  );
  assert.equal(
    result.status,
    "professional-verification",
    JSON.stringify({
      accountReads: adminGetUser.mock.callCount(),
      getUser: getUser.mock.callCount(),
      groups: listGroups.mock.callCount(),
      queries: queryUsers.mock.calls.map(({ arguments: [{ text }] }) => text),
    }),
  );
  assert.equal(createProfile.mock.callCount(), 0);
  for (const name of ["access", "id", "session", "refresh"] as const)
    assert.equal(cookieJar.has(cookieName(name)), false);
  const browser = cookieJar.get(cookieName("professional-verification"));
  assert.equal(browser?.options.httpOnly, true);
  assert.equal(browser?.value.length, 43);
  assert.ok(
    !String(context.encrypted_tokens).includes(
      "synthetic-restricted-refresh-token",
    ),
  );
});

for (const [name, args] of [
  ["invalid signature", [{}, {}, true]],
  ["missing scope", [{ scope: "" }, {}, false]],
  [
    "different token username",
    [{}, { "cognito:username": "another-username" }, false],
  ],
  ["stale role", [{ "cognito:groups": ["NUTRITIONIST"] }, {}, false]],
  ["patient", [{ "cognito:groups": ["PATIENT"] }, {}, false]],
  ["administrator", [{ "cognito:groups": ["ADMIN"] }, {}, false]],
] as const) {
  test(`${name} cannot enter restricted verification`, async () => {
    const result = await signIn(tokens(args[0], args[1], args[2]));
    assert.notEqual(result.status, "professional-verification");
    assert.equal(cookieJar.size, 0);
  });
}

for (const [name, change] of [
  [
    "disabled account",
    () => {
      enabled = false;
    },
  ],
  [
    "conflicting groups",
    () => {
      groups = ["DOCTOR", "ADMIN"];
    },
  ],
  [
    "missing provenance",
    () => {
      marker = undefined;
    },
  ],
  [
    "no operation record",
    () => {
      marker = "977d71f4-ae70-4051-a727-94ac4a8d2200";
    },
  ],
  [
    "changed email",
    () => {
      accountEmail = "changed@example.test";
    },
  ],
] as const) {
  test(`${name} fails restricted verification`, async () => {
    change();
    assert.equal((await signIn()).status, "unverified-email");
    assert.equal(cookieJar.size, 0);
  });
}

test("code send is throttled, incorrect and expired codes are safe, and success requires fresh sign-in", async () => {
  assert.equal((await signIn()).status, "professional-verification");
  const jar = await store();
  const view = await manageProfessionalVerification(jar, "read");
  assert.equal(view.status, "ready");
  if (view.status === "ready")
    assert.equal(view.destination, "p•••@example.test");
  requestProfessionalCode.mock.mockImplementationOnce(async () => {});
  assert.equal(
    (await manageProfessionalVerification(jar, "send")).status,
    "sent",
  );
  assert.equal(
    (await manageProfessionalVerification(jar, "send")).status,
    "cooldown",
  );
  assert.equal(requestProfessionalCode.mock.callCount(), 1);
  assert.equal(
    requestProfessionalCode.mock.calls[0]?.arguments[0].input.AttributeName,
    "email",
  );

  for (const [name, status] of [
    ["CodeMismatchException", "invalid-code"],
    ["ExpiredCodeException", "expired-code"],
  ]) {
    context.last_verify_attempt_at = timestamp.toISOString();
    verifyProfessionalCode.mock.mockImplementationOnce(async () => {
      throw Object.assign(new Error("private"), { name });
    });
    assert.equal(
      (await manageProfessionalVerification(jar, "verify", "000123")).status,
      status,
    );
  }
  context.last_verify_attempt_at = timestamp.toISOString();
  verifyProfessionalCode.mock.mockImplementationOnce(async ({ input }) => {
    assert.equal(input.AttributeName, "email");
    assert.equal(input.Code, "000123");
    verified = true;
  });
  const handle = cookieJar.get(cookieName("professional-verification"));
  assert.ok(handle);
  assert.equal(
    (await manageProfessionalVerification(jar, "verify", "000123")).status,
    "verified",
  );
  assert.equal(cookieJar.size, 0);
  assert.equal(context.encrypted_tokens, null);
  assert.equal(revoke.mock.callCount(), 1);
  cookieJar.set(handle.name, handle);
  assert.equal(
    (await manageProfessionalVerification(jar, "verify", "000123")).status,
    "expired",
  );
  assert.equal(
    (await signIn(tokens({}, { email_verified: true }))).status,
    "authenticated",
  );
});

test("expired and tampered handles cannot be used to send codes", async () => {
  await signIn();
  const handle = cookieJar.get(cookieName("professional-verification"));
  assert.ok(handle);
  const jar = await store();
  cookieJar.set(handle.name, { ...handle, value: "a".repeat(43) });
  assert.equal(
    (await manageProfessionalVerification(jar, "send")).status,
    "expired",
  );
  cookieJar.set(handle.name, handle);
  context.expires_at = timestamp.toISOString();
  assert.equal(
    (await manageProfessionalVerification(jar, "send")).status,
    "expired",
  );
  assert.equal(requestProfessionalCode.mock.callCount(), 0);
});

test("verification ciphertext authenticates the browser handle and the operation", () => {
  const secret = {
    accessToken: "synthetic-access",
    idToken: "synthetic-id",
    refreshToken: "synthetic-refresh",
  };
  const handle = "a".repeat(43);
  const sealed = sealVerificationTokens(secret, key, handle, id);
  assert.deepEqual(openVerificationTokens(sealed, key, handle, id), secret);
  assert.equal(
    openVerificationTokens(sealed, key, "b".repeat(43), id),
    undefined,
  );
  assert.equal(openVerificationTokens(sealed, key, handle, sub), undefined);
  assert.equal(
    openVerificationTokens(sealed.slice(2), key, handle, id),
    undefined,
  );
});

test("cancellation invalidates the context and revokes the restricted refresh token", async () => {
  await signIn();
  const handle = cookieJar.get(cookieName("professional-verification"));
  assert.ok(handle);
  assert.equal(
    (await manageProfessionalVerification(await store(), "cancel")).status,
    "cancelled",
  );
  assert.equal(cookieJar.has(handle.name), false);
  assert.equal(context.encrypted_tokens, null);
  assert.equal(revoke.mock.callCount(), 1);
  cookieJar.set(handle.name, handle);
  assert.equal(
    (await manageProfessionalVerification(await store(), "read")).status,
    "expired",
  );
});

test("a group or email change during verification blocks the code write", async () => {
  await signIn();
  const jar = await store();
  accountEmail = "changed@example.test";
  assert.equal(
    (await manageProfessionalVerification(jar, "send")).status,
    "denied",
  );
  accountEmail = email;
  groups = ["NUTRITIONIST"];
  assert.equal(
    (await manageProfessionalVerification(jar, "verify", "000123")).status,
    "denied",
  );
  assert.equal(requestProfessionalCode.mock.callCount(), 0);
  assert.equal(verifyProfessionalCode.mock.callCount(), 0);
});
