import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { Readable } from "node:stream";
import { beforeEach, mock, type TestContext, test } from "node:test";
import {
  ChallengeNameType,
  CognitoIdentityProviderClient,
  GetUserCommand,
  InitiateAuthCommand,
  InternalErrorException,
  InvalidParameterException,
  InvalidPasswordException,
  NotAuthorizedException,
  PasswordResetRequiredException,
  RespondToAuthChallengeCommand,
  RevokeTokenCommand,
  TooManyRequestsException,
  UserNotConfirmedException,
  UserNotFoundException,
} from "@aws-sdk/client-cognito-identity-provider";
import { FetchError } from "aws-jwt-verify/error";
import { QueryBuilder } from "drizzle-orm/pg-core";
import { PathnameContext } from "next/dist/shared/lib/hooks-client-context.shared-runtime";
import { createElement } from "react";
import { renderToReadableStream } from "react-dom/server";
import ChangePasswordPage from "@/app/(auth)/change-password/page";
import LoginPage from "@/app/(auth)/login/page";
import AccountPage from "@/app/(dashboard)/account/page";
import AdminDashboardPage from "@/app/(dashboard)/admin/dashboard/page";
import DoctorDashboardPage from "@/app/(dashboard)/doctor/dashboard/page";
import DashboardLayout from "@/app/(dashboard)/layout";
import NutritionistDashboardPage from "@/app/(dashboard)/nutritionist/dashboard/page";
import PatientDashboardPage from "@/app/(dashboard)/patient/dashboard/page";
import PatientExercisePage from "@/app/(dashboard)/patient/exercise/page";
import PatientGlucosePage from "@/app/(dashboard)/patient/glucose/page";
import PatientMealsPage from "@/app/(dashboard)/patient/meals/page";
import { GET as downloadReport } from "@/app/api/reports/[reportId]/download/route";
import { glucoseReadings } from "@/db/schema/glucose-readings";
import { AccountDetails } from "@/features/auth/components/account-details";
import { loginSchema } from "@/features/auth/schemas/login-schema";
import type {
  ApplicationRole,
  DashboardPath,
  ProviderRecordPermission,
} from "@/features/authorization/role-policy";
import {
  AuthorizationError,
  requirePermission,
} from "@/features/authorization/server/authorization";
import {
  patientOwnershipScope,
  requireActiveCareAssignment,
  requirePatientOwnership,
} from "@/features/authorization/server/patient-record-access";
import { listAssignments } from "@/features/care-assignments/server/assignment-directory";
import {
  activateAssignment,
  createAssignment,
  getAssignmentDetail,
  revokeAssignment,
} from "@/features/care-assignments/server/assignment-service";
import { readPatientDashboard } from "@/features/dashboards/server/patient-dashboard";
import { ExerciseForm } from "@/features/exercise/components/exercise-form";
import { ExerciseDeletePrompt } from "@/features/exercise/components/exercise-history-list";
import {
  submitExercise,
  submitExerciseCorrection,
  submitExerciseDeletion,
} from "@/features/exercise/server/exercise-actions";
import { GlucoseForm } from "@/features/glucose/components/glucose-form";
import { GlucoseHistory } from "@/features/glucose/components/glucose-history";
import { GlucoseDeletePrompt } from "@/features/glucose/components/glucose-history-list";
import {
  submitGlucoseCorrection,
  submitGlucoseDeletion,
  submitGlucoseReading,
} from "@/features/glucose/server/glucose-actions";
import { submitGlucoseReport } from "@/features/glucose/server/glucose-report";
import { readRecentGlucose } from "@/features/glucose/server/glucose-repository";
import { MealForm } from "@/features/meals/components/meal-form";
import { MealHistory } from "@/features/meals/components/meal-history";
import { MealDeletePrompt } from "@/features/meals/components/meal-history-list";
import { mealSchema } from "@/features/meals/schemas/meal-schema";
import {
  submitMeal,
  submitMealCorrection,
  submitMealDeletion,
} from "@/features/meals/server/meal-actions";
import { readRecentMeals } from "@/features/meals/server/meal-repository";
import { resolveMealTime } from "@/features/meals/server/meal-time";
import { SIDEBAR_PREFERENCE_COOKIE } from "@/features/navigation/sidebar-preference";
import { PatientHealthPage } from "@/features/patients/components/patient-health-page";
import {
  submitPatientOnboarding,
  submitPatientProfile,
} from "@/features/patients/server/patient-profile-actions";
import {
  getOwnOnboardingState,
  getOwnPatientProfile,
} from "@/features/patients/server/patient-profile-service";
import { MyReports } from "@/features/reports/components/my-reports";
import { listMyReports } from "@/features/reports/server/patient-reports";
import { submitProfile } from "@/features/users/server/profile-actions";
import { createCognitoTokenVerifier } from "@/server/auth/cognito-tokens";
import {
  renderWithAppRouter,
  withAppRouter,
} from "@/shared/components/route-button-test-support";
import { AlertDialog } from "@/shared/components/ui/alert-dialog";
import { patientDateTimeFormat } from "@/shared/lib/patient-date-time";
import { authenticateWithPassword } from "./cognito-authentication";
import {
  submitEmailConfirmation,
  submitPatientSetupRetry,
} from "./email-verification-actions";
import {
  cancelPasswordChallenge,
  submitPasswordChallenge,
} from "./password-challenge-actions";
import { getPasswordChallengeForm } from "./password-challenge-state";
import { submitRegistration } from "./registration-action";
import { confirm, signup } from "./registration-test-setup.mjs";
import { getSession, refreshSession } from "./session";
import {
  renewSessionAction,
  submitLogin,
  submitLogout,
} from "./session-actions";
import { cookieName, epochSeconds, REFRESH_LIFETIME } from "./session-cookies";
import {
  addToGroup,
  adminGetUser,
  applicationUser,
  completeProvisioning,
  config,
  cookieJar,
  createProfile,
  ensurePatientProfile,
  findUserByCognitoSub,
  getCognitoConnection,
  getUser,
  initiate,
  issuer,
  jwksFetch,
  listDirectoryUsers,
  listGroups,
  lockUserByCognitoSub,
  refresh,
  requestHeaders,
  resetProvisioning,
  respond,
  revalidatePath,
  revoke,
  setCookie,
  signJwt,
  updateUserAttributes,
  verifyProfessionalCode,
} from "./session-test-setup.mjs";

const email = "patient@example.test";
const password = "  a  ";
const sub = "d7757457-2039-45d6-9094-0148b0320340";
const refreshToken = "synthetic-private-refresh";
const identity = { sub, email, emailVerified: true, name: "Synthetic Patient" };
const authenticatedSession = {
  status: "authenticated",
  identity,
  user: applicationUser,
  role: "PATIENT",
};
const signInFailure =
  "Sign-in failed. Check your email and password, and make sure your email is verified.";
const errorMetadata = {
  $metadata: {},
  message: "synthetic-private-provider-detail",
};

const dashboardRoutes = [
  ["PATIENT", "/patient/dashboard", "Patient", PatientDashboardPage],
  ["DOCTOR", "/doctor/dashboard", "Doctor", DoctorDashboardPage],
  [
    "NUTRITIONIST",
    "/nutritionist/dashboard",
    "Nutritionist",
    NutritionistDashboardPage,
  ],
  ["ADMIN", "/admin/dashboard", "Administrator", AdminDashboardPage],
] as const satisfies ReadonlyArray<
  readonly [ApplicationRole, DashboardPath, string, typeof PatientDashboardPage]
>;

const patientProfileId = "f0c64858-0a7b-4fd5-962f-19c23437b014";
const otherProfileId = "83ad194e-9b00-4f5b-94cb-2cf1c5f340fd";
const otherProviderId = "06314c69-ba78-4eac-a614-d46a679d0fa6";
let queryUsers: typeof import("./session-test-setup.mjs").queryUsers;

let tokenRole: ApplicationRole;

function useCognitoRole(role: ApplicationRole) {
  tokenRole = role;
}

function disableAccount() {
  getUser.mock.mockImplementation(async () => {
    throw new NotAuthorizedException({
      ...errorMetadata,
      message: "User is disabled.",
    });
  });
}

function accessFailure(code: AuthorizationError["code"], status: number) {
  return (error: unknown) =>
    error instanceof AuthorizationError &&
    error.code === code &&
    error.status === status &&
    error.message === "Access could not be granted.";
}

function form(
  fields: Record<string, string> = {
    email: "  Patient@Example.TEST  ",
    password,
  },
) {
  const values = new FormData();
  for (const [key, value] of Object.entries(fields)) values.set(key, value);
  return values;
}

function redirectTo(path: string) {
  return (error: unknown) =>
    error instanceof Error &&
    "digest" in error &&
    typeof error.digest === "string" &&
    error.digest.startsWith(`NEXT_REDIRECT;replace;${path};`);
}

function access(claims: Record<string, unknown> = {}, wrongKey = false) {
  return signJwt(
    {
      iss: issuer,
      exp: epochSeconds() + 300,
      sub,
      client_id: config.clientId,
      token_use: "access",
      username: "synthetic-user",
      scope: "aws.cognito.signin.user.admin",
      "cognito:groups": [tokenRole],
      ...claims,
    },
    wrongKey,
  );
}

function id(claims: Record<string, unknown> = {}) {
  return signJwt({
    iss: issuer,
    exp: epochSeconds() + 600,
    sub,
    aud: config.clientId,
    token_use: "id",
    email,
    email_verified: true,
    name: identity.name,
    "cognito:groups": ["ADMIN"],
    ...claims,
  });
}

function authResult(
  AuthenticationResult = {
    AccessToken: access(),
    IdToken: id(),
    RefreshToken: refreshToken,
  },
) {
  return { AuthenticationResult };
}

async function signIn(
  response = authResult(),
  path: DashboardPath = "/patient/dashboard",
) {
  initiate.mock.mockImplementationOnce(async () => response);
  await assert.rejects(
    submitLogin({ status: "idle" }, form()),
    redirectTo(path),
  );
}

function getCookie(name: Parameters<typeof cookieName>[0]) {
  const cookie = cookieJar.get(cookieName(name));
  assert.ok(cookie);
  return cookie;
}

function expireShortCookies() {
  cookieJar.delete(cookieName("access"));
  cookieJar.delete(cookieName("id"));
}

beforeEach(async () => {
  ({ queryUsers } = await import("./session-test-setup.mjs"));
  cookieJar.clear();
  resetProvisioning();
  confirm.mock.restore();
  confirm.mock.resetCalls();
  signup.mock.restore();
  signup.mock.resetCalls();
  tokenRole = "PATIENT";
  requestHeaders.set("origin", "https://example.test");
  process.env.AUTH_SESSION_SECRET = "ab".repeat(32);
  process.env.AWS_REGION = "us-east-1";
  process.env.COGNITO_USER_POOL_ID = config.userPoolId;
  process.env.COGNITO_CLIENT_ID = config.clientId;
  process.env.COGNITO_CLIENT_SECRET = config.clientSecret;
  Object.assign(process.env, { NODE_ENV: "test" });
  for (const fn of [
    initiate,
    respond,
    revoke,
    setCookie,
    jwksFetch,
    getCognitoConnection,
    getUser,
    listGroups,
    adminGetUser,
    listDirectoryUsers,
    addToGroup,
    createProfile,
    ensurePatientProfile,
    findUserByCognitoSub,
    lockUserByCognitoSub,
    refresh,
    revalidatePath,
    queryUsers,
  ]) {
    fn.mock.restore();
    fn.mock.resetCalls();
  }
  listGroups.mock.mockImplementation(async () => ({
    Groups: [{ GroupName: tokenRole }],
  }));
});

const challengeCookie = () => cookieName("password-challenge");
const challengeSession = "synthetic-private-challenge";
const newPassword = "Synthetic-Password9";
const idle = { status: "idle" } as const;

function challengeResponse(parameters: Record<string, string> = {}) {
  return {
    ChallengeName: ChallengeNameType.NEW_PASSWORD_REQUIRED,
    Session: challengeSession,
    ChallengeParameters: {
      USER_ID_FOR_SRP: "synthetic-user",
      requiredAttributes: "[]",
      userAttributes: JSON.stringify({ email }),
      ...parameters,
    },
  };
}

async function openPasswordChallenge(response = challengeResponse()) {
  initiate.mock.mockImplementationOnce(async () => response);
  await assert.rejects(
    submitLogin(idle, form()),
    redirectTo("/change-password"),
  );
  const challenge = await getPasswordChallengeForm();
  assert.ok(challenge);
  return challenge;
}

function sendPassword(formKey: string, confirmation = newPassword) {
  return submitPasswordChallenge(
    formKey,
    idle,
    form({
      password: newPassword,
      confirmPassword: confirmation,
    }),
  );
}

function enableChallengeAccount(Enabled = true) {
  adminGetUser.mock.mockImplementation(async () => ({
    Enabled,
    Username: "synthetic-user",
    UserAttributes: [
      { Name: "sub", Value: sub },
      { Name: "email_verified", Value: "true" },
    ],
  }));
}

test("temporary-password sign-in opens only an opaque, protected challenge cookie", async () => {
  Object.assign(process.env, { NODE_ENV: "production" });
  const challenge = await openPasswordChallenge();
  assert.deepEqual(Object.keys(challenge).sort(), [
    "email",
    "formKey",
    "hasUnsupportedRequiredAttributes",
    "requiresFullName",
  ]);
  assert.equal(challenge.hasUnsupportedRequiredAttributes, false);
  assert.equal(challenge.requiresFullName, false);
  assert.equal(challenge.email, email);
  assert.equal(cookieJar.size, 1);
  const cookie = cookieJar.get(challengeCookie());
  assert.ok(cookie);
  assert.match(cookie.name, /^__Host-/);
  assert.match(cookie.value, /^[A-Za-z0-9_-]{43}$/);
  assert.notEqual(cookie.value, challenge.formKey);
  assert.equal(cookie.options.httpOnly, true);
  assert.equal(cookie.options.secure, true);
  assert.equal(cookie.options.sameSite, "lax");
  assert.equal(cookie.options.path, "/");
  assert.ok(cookie.options.expires.getTime() <= Date.now() + 180_000);
  assert.deepEqual(await getSession(), { status: "signed-out" });
  assert.equal(lockUserByCognitoSub.mock.callCount(), 0);
});

test("the password setup route redirects without state and renders only safe form data with state", async () => {
  const renderPage = async (onError: (error: unknown) => void) => {
    const stream = await renderToReadableStream(
      createElement(ChangePasswordPage),
      { onError },
    );
    await stream.allReady;
    return new Response(stream).text();
  };
  const failures: unknown[] = [];
  const signedOut = await renderPage((error) => failures.push(error));
  assert.equal(failures.length, 1);
  assert.ok(redirectTo("/login")(failures[0]));
  assert.doesNotMatch(signedOut, /name="confirmPassword"/);

  const challenge = await openPasswordChallenge();
  const markup = await renderPage((error) => {
    throw error;
  });
  assert.match(markup, /Set your new password/);
  assert.match(markup, /readonly=""/i);
  assert.match(markup, /patient@example.test/);
  assert.match(markup, /name="password"/);
  assert.match(markup, /name="confirmPassword"/);
  assert.match(markup, /autoComplete="new-password"/i);
  assert.match(markup, /Back to sign in/);
  assert.ok(!markup.includes(challengeSession));
  assert.ok(!markup.includes(challenge.formKey));
  assert.ok(!markup.includes(config.clientSecret));
  await assert.rejects(
    cancelPasswordChallenge(challenge.formKey),
    redirectTo("/login"),
  );
});

test("first login fails closed without a Cognito session or canonical username", async () => {
  for (const response of [
    { ...challengeResponse(), Session: undefined },
    { ...challengeResponse(), ChallengeParameters: {} },
  ]) {
    initiate.mock.mockImplementationOnce(async () => response);
    const result = await submitLogin(idle, form());
    assert.equal(result.status, "error");
    assert.equal(cookieJar.size, 0);
  }
});

test("a correct temporary password redirects even when protected attributes are missing", async () => {
  for (const requiredAttributes of [
    '["userAttributes.email"]',
    '["userAttributes.custom:dms_public_signup"]',
    '["userAttributes.email_verified"]',
  ]) {
    const challenge = await openPasswordChallenge(
      challengeResponse({ requiredAttributes, userAttributes: "{}" }),
    );
    assert.equal(challenge.hasUnsupportedRequiredAttributes, true);
    const stream = await renderToReadableStream(
      createElement(ChangePasswordPage),
    );
    await stream.allReady;
    const markup = await new Response(stream).text();
    assert.match(markup, /missing required profile information/);
    assert.match(markup, /Back to sign in/);
    assert.doesNotMatch(markup, /name="password"|userAttributes\./);
    const submission = await sendPassword(challenge.formKey);
    assert.equal(submission.status, "error");
    assert.match(submission.message, /missing required profile information/);
    assert.deepEqual(await getSession(), { status: "signed-out" });
    await assert.rejects(
      cancelPasswordChallenge(challenge.formKey),
      redirectTo("/login"),
    );
  }
  assert.equal(respond.mock.callCount(), 0);
  assert.equal(cookieJar.size, 0);
});

test("the first-login form asks for a missing full name and validates it before submitting", async () => {
  const challenge = await openPasswordChallenge(
    challengeResponse({
      requiredAttributes: '["userAttributes.name"]',
    }),
  );
  const stream = await renderToReadableStream(
    createElement(ChangePasswordPage),
  );
  await stream.allReady;
  const markup = await new Response(stream).text();
  assert.match(markup, /name="fullName"/);
  assert.match(markup, /name="password"/);
  assert.doesNotMatch(
    markup,
    /missing required profile information|userAttributes\./,
  );
  const result = await sendPassword(challenge.formKey);
  assert.equal(result.status, "error");
  assert.deepEqual(result.fieldErrors?.fullName, ["Enter your full name."]);
  assert.equal(respond.mock.callCount(), 0);
  assert.equal((await getPasswordChallengeForm())?.formKey, challenge.formKey);
  await assert.rejects(
    cancelPasswordChallenge(challenge.formKey),
    redirectTo("/login"),
  );
});

test("first login preserves a Cognito name and rejects a submitted replacement", async () => {
  enableChallengeAccount();
  const { formKey, requiresFullName, hasUnsupportedRequiredAttributes } =
    await openPasswordChallenge(
      challengeResponse({
        requiredAttributes: '["userAttributes.name","userAttributes.email"]',
        userAttributes: JSON.stringify({ name: "Existing User", email }),
      }),
    );
  assert.equal(requiresFullName, false);
  assert.equal(hasUnsupportedRequiredAttributes, false);
  const submission = await submitPasswordChallenge(
    formKey,
    idle,
    form({
      fullName: "Replacement Name",
      password: newPassword,
      confirmPassword: newPassword,
    }),
  );
  assert.equal(submission.status, "error");
  assert.equal(respond.mock.callCount(), 0);

  respond.mock.mockImplementationOnce(async () => authResult());
  await assert.rejects(sendPassword(formKey), redirectTo("/patient/dashboard"));
  const responses =
    respond.mock.calls[0]?.arguments[0].input.ChallengeResponses;
  assert.ok(responses);
  assert.equal("userAttributes.name" in responses, false);
  assert.equal("userAttributes.email" in responses, false);
});

test("an incorrect temporary password stays on login with invalid-credentials feedback", async () => {
  initiate.mock.mockImplementationOnce(async () => {
    throw new NotAuthorizedException(errorMetadata);
  });
  assert.deepEqual(await submitLogin(idle, form()), {
    status: "error",
    message: signInFailure,
  });
  assert.equal(await getPasswordChallengeForm(), undefined);
  assert.equal(cookieJar.size, 0);
});

test("an absent, expired or tampered challenge cannot be read or submitted", async () => {
  assert.equal(await getPasswordChallengeForm(), undefined);
  await assert.rejects(
    sendPassword("missing"),
    redirectTo("/login?passwordSetup=expired"),
  );
  const { formKey } = await openPasswordChallenge();
  const cookie = cookieJar.get(challengeCookie());
  assert.ok(cookie);
  cookieJar.set(challengeCookie(), { ...cookie, value: "x".repeat(43) });
  assert.equal(await getPasswordChallengeForm(), undefined);
  await assert.rejects(
    sendPassword(formKey),
    redirectTo("/login?passwordSetup=expired"),
  );
  cookieJar.set(challengeCookie(), cookie);
  const now = Date.now();
  const clock = mock.method(Date, "now", () => now + 180_001);
  try {
    assert.equal(await getPasswordChallengeForm(), undefined);
    await assert.rejects(
      sendPassword(formKey),
      redirectTo("/login?passwordSetup=expired"),
    );
  } finally {
    clock.mock.restore();
  }
  assert.equal(respond.mock.callCount(), 0);
});

test("an older form cannot submit or cancel another identity's challenge", async () => {
  const first = await openPasswordChallenge();
  const second = await openPasswordChallenge(
    challengeResponse({
      USER_ID_FOR_SRP: "other-synthetic-user",
      userAttributes: '{"email":"second@example.test"}',
    }),
  );
  await assert.rejects(
    sendPassword(first.formKey),
    redirectTo("/login?passwordSetup=expired"),
  );
  await assert.rejects(
    cancelPasswordChallenge(first.formKey),
    redirectTo("/login"),
  );
  assert.deepEqual(await getPasswordChallengeForm(), second);
  assert.equal(respond.mock.callCount(), 0);
  await assert.rejects(
    cancelPasswordChallenge(second.formKey),
    redirectTo("/login"),
  );
  assert.equal(cookieJar.size, 0);
});

test("password setup rejects missing values, mismatch, policy violations and identity injection before consuming", async () => {
  const { formKey } = await openPasswordChallenge();
  const mismatch = await sendPassword(formKey, "Different1!");
  assert.equal(mismatch.status, "error");
  assert.deepEqual(mismatch.fieldErrors?.confirmPassword, [
    "Passwords must match.",
  ]);
  for (const values of [
    {},
    { password: "short", confirmPassword: "short" },
    { password: "Valid1!".repeat(37), confirmPassword: "Valid1!".repeat(37) },
    {
      password: newPassword,
      confirmPassword: newPassword,
      username: "another-user",
    },
  ]) {
    const state = await submitPasswordChallenge(
      formKey,
      idle,
      form(values as Record<string, string>),
    );
    assert.equal(state.status, "error");
  }
  assert.equal((await getPasswordChallengeForm())?.formKey, formKey);
  assert.equal(respond.mock.callCount(), 0);
  await assert.rejects(cancelPasswordChallenge(formKey), redirectTo("/login"));
});

for (const [role, dashboard] of dashboardRoutes) {
  test(`completed first login checks the account and opens the ${role} dashboard`, async () => {
    useCognitoRole(role);
    enableChallengeAccount();
    const { formKey } = await openPasswordChallenge(
      challengeResponse({ USERNAME: email }),
    );
    const oldCookie = cookieJar.get(challengeCookie());
    assert.ok(oldCookie);
    respond.mock.mockImplementationOnce(async () => authResult());
    await assert.rejects(sendPassword(formKey), redirectTo(dashboard));
    const command = respond.mock.calls[0]?.arguments[0];
    assert.ok(command instanceof RespondToAuthChallengeCommand);
    assert.deepEqual(command.input, {
      ClientId: config.clientId,
      ChallengeName: "NEW_PASSWORD_REQUIRED",
      Session: challengeSession,
      ChallengeResponses: {
        USERNAME: "synthetic-user",
        NEW_PASSWORD: newPassword,
        SECRET_HASH: createHmac("sha256", config.clientSecret)
          .update(`synthetic-user${config.clientId}`)
          .digest("base64"),
      },
    });
    assert.equal(getUser.mock.callCount(), 1);
    assert.equal(listGroups.mock.callCount(), 1);
    assert.deepEqual(lockUserByCognitoSub.mock.calls[0]?.arguments, [sub]);
    assert.equal(
      ensurePatientProfile.mock.callCount(),
      role === "PATIENT" ? 1 : 0,
    );
    assert.equal(addToGroup.mock.callCount(), 0);
    assert.equal(cookieJar.size, 4);
    cookieJar.set(challengeCookie(), oldCookie);
    await assert.rejects(
      sendPassword(formKey),
      redirectTo("/login?passwordSetup=expired"),
    );
    assert.equal(respond.mock.callCount(), 1);
  });

  test(`first login can set a required name and open the ${role} dashboard`, async () => {
    useCognitoRole(role);
    enableChallengeAccount();
    const { formKey } = await openPasswordChallenge(
      challengeResponse({
        requiredAttributes: '["userAttributes.name"]',
      }),
    );
    lockUserByCognitoSub.mock.mockImplementationOnce(async () => undefined);
    const fullName = "Synthetic First Login";
    respond.mock.mockImplementationOnce(async () =>
      authResult({
        AccessToken: access(),
        IdToken: id({ name: fullName }),
        RefreshToken: refreshToken,
      }),
    );
    await assert.rejects(
      submitPasswordChallenge(
        formKey,
        idle,
        form({
          fullName: `  ${fullName}  `,
          password: newPassword,
          confirmPassword: newPassword,
        }),
      ),
      redirectTo(dashboard),
    );
    assert.equal(
      respond.mock.calls[0]?.arguments[0].input.ChallengeResponses?.[
        "userAttributes.name"
      ],
      fullName,
    );
    assert.deepEqual(createProfile.mock.calls[0]?.arguments[0], {
      cognitoSub: sub,
      fullName,
    });
    assert.equal(cookieJar.size, 4);
  });
}

test("an in-flight challenge cannot be reused even with the original cookie", async () => {
  enableChallengeAccount();
  const { formKey } = await openPasswordChallenge();
  const oldCookie = cookieJar.get(challengeCookie());
  assert.ok(oldCookie);
  const started = Promise.withResolvers<void>();
  const finish = Promise.withResolvers<void>();
  respond.mock.mockImplementationOnce(async () => {
    started.resolve();
    await finish.promise;
    return authResult();
  });
  const first = assert.rejects(
    sendPassword(formKey),
    redirectTo("/patient/dashboard"),
  );
  await started.promise;
  cookieJar.set(challengeCookie(), oldCookie);
  try {
    await assert.rejects(
      sendPassword(formKey),
      redirectTo("/login?passwordSetup=expired"),
    );
    assert.equal(respond.mock.callCount(), 1);
  } finally {
    finish.resolve();
  }
  await first;
});

test("cancellation requires a browser origin and invalidates the original challenge", async () => {
  const { formKey } = await openPasswordChallenge();
  const oldCookie = cookieJar.get(challengeCookie());
  assert.ok(oldCookie);
  requestHeaders.delete("origin");
  await assert.rejects(cancelPasswordChallenge(formKey), redirectTo("/login"));
  assert.equal((await getPasswordChallengeForm())?.formKey, formKey);
  requestHeaders.set("origin", "https://example.test");
  await assert.rejects(cancelPasswordChallenge(formKey), redirectTo("/login"));
  assert.equal(cookieJar.size, 0);
  cookieJar.set(challengeCookie(), oldCookie);
  await assert.rejects(
    sendPassword(formKey),
    redirectTo("/login?passwordSetup=expired"),
  );
  assert.equal(respond.mock.callCount(), 0);
});

const unsuccessfulChallengeResponses = [
  [
    "password policy",
    "policy",
    () => {
      throw new InvalidPasswordException(errorMetadata);
    },
  ],
  [
    "throttling",
    "throttled",
    () => {
      throw new TooManyRequestsException(errorMetadata);
    },
  ],
  [
    "expired or rejected Cognito session",
    "rejected",
    () => {
      throw new NotAuthorizedException(errorMetadata);
    },
  ],
  [
    "invalid challenge response",
    "rejected",
    () => {
      throw new InvalidParameterException(errorMetadata);
    },
  ],
  [
    "network failure",
    "unavailable",
    () => {
      throw new Error(errorMetadata.message);
    },
  ],
  [
    "missing tokens",
    "unavailable",
    () => ({ AuthenticationResult: { AccessToken: access() } }),
  ],
  [
    "follow-up MFA",
    "additional",
    () => ({
      ...authResult(),
      ChallengeName: ChallengeNameType.SOFTWARE_TOKEN_MFA,
      Session: "synthetic-next-challenge",
    }),
  ],
] as const;

for (const [name, outcome, response] of unsuccessfulChallengeResponses) {
  test(`first-login ${name} consumes the challenge without creating a session`, async () => {
    const { formKey } = await openPasswordChallenge();
    respond.mock.mockImplementationOnce(async () => response());
    await assert.rejects(
      sendPassword(formKey),
      redirectTo(`/login?passwordSetup=${outcome}`),
    );
    assert.equal(cookieJar.size, 0);
    assert.equal(adminGetUser.mock.callCount(), 0);
    assert.equal(lockUserByCognitoSub.mock.callCount(), 0);
    assert.equal(respond.mock.callCount(), 1);
  });
}

const unauthorizedChallengeTokens = [
  [
    "missing token role",
    { "cognito:groups": undefined },
    ["DOCTOR"],
    "role-missing",
  ],
  ["missing current role", {}, [], "role-missing"],
  [
    "multiple token roles",
    { "cognito:groups": ["DOCTOR", "ADMIN"] },
    ["DOCTOR"],
    "role-conflict",
  ],
  ["multiple current roles", {}, ["DOCTOR", "ADMIN"], "role-conflict"],
  ["stale role", {}, ["ADMIN"], "role-changed"],
  [
    "substituted username",
    { username: "different-synthetic-user" },
    ["DOCTOR"],
    "denied",
  ],
] as const;

for (const [
  name,
  claims,
  currentRoles,
  feedback,
] of unauthorizedChallengeTokens) {
  test(`first-login ${name} denies application access`, async () => {
    useCognitoRole("DOCTOR");
    enableChallengeAccount();
    listGroups.mock.mockImplementationOnce(async () => ({
      Groups: currentRoles.map((GroupName) => ({ GroupName })),
    }));
    const { formKey } = await openPasswordChallenge();
    respond.mock.mockImplementationOnce(async () =>
      authResult({
        AccessToken: access(claims),
        IdToken: id(),
        RefreshToken: refreshToken,
      }),
    );
    await assert.rejects(
      sendPassword(formKey),
      redirectTo(`/login?passwordSetup=${feedback}`),
    );
    assert.equal(cookieJar.size, 0);
    assert.equal(lockUserByCognitoSub.mock.callCount(), 0);
    assert.equal(revoke.mock.callCount(), 1);
  });
}

test("a disabled Cognito account remains blocked even if token issuance succeeded", async () => {
  enableChallengeAccount(false);
  const { formKey } = await openPasswordChallenge();
  respond.mock.mockImplementationOnce(async () => authResult());
  await assert.rejects(
    sendPassword(formKey),
    redirectTo("/login?passwordSetup=disabled"),
  );
  assert.equal(lockUserByCognitoSub.mock.callCount(), 0);
  assert.equal(cookieJar.size, 0);
});

test("unverified email gets explicit recovery guidance after first-login password change and on retry", async () => {
  const { formKey } = await openPasswordChallenge();
  const response = authResult({
    AccessToken: access(),
    IdToken: id({ email_verified: false }),
    RefreshToken: refreshToken,
  });
  respond.mock.mockImplementationOnce(async () => response);
  await assert.rejects(
    sendPassword(formKey),
    redirectTo("/login?passwordSetup=email-unverified"),
  );
  assert.equal(cookieJar.size, 0);
  assert.equal(lockUserByCognitoSub.mock.callCount(), 0);
  assert.equal(revoke.mock.callCount(), 1);

  const stream = await renderToReadableStream(
    withAppRouter(
      LoginPage({
        searchParams: Promise.resolve({ passwordSetup: "email-unverified" }),
      }),
    ),
  );
  await stream.allReady;
  const markup = await new Response(stream).text();
  assert.match(markup, /Your password was changed/);
  assert.match(markup, /confirm your email is verified/);

  initiate.mock.mockImplementationOnce(async () => response);
  const retry = await submitLogin(idle, form({ email, password: newPassword }));
  assert.equal(retry.status, "error");
  assert.match(retry.message, /Verify your account email before signing in/);
  assert.equal(cookieJar.size, 0);
});

test("Cognito access-token rejection blocks the completed challenge", async () => {
  enableChallengeAccount();
  disableAccount();
  const { formKey } = await openPasswordChallenge();
  respond.mock.mockImplementationOnce(async () => authResult());
  await assert.rejects(
    sendPassword(formKey),
    redirectTo("/login?passwordSetup=denied"),
  );
  assert.equal(getUser.mock.callCount(), 1);
  assert.equal(lockUserByCognitoSub.mock.callCount(), 0);
  assert.equal(cookieJar.size, 0);
});

test("an unverifiable token pair cannot complete first login", async () => {
  const { formKey } = await openPasswordChallenge();
  respond.mock.mockImplementationOnce(async () =>
    authResult({
      AccessToken: access({}, true),
      IdToken: id(),
      RefreshToken: refreshToken,
    }),
  );
  await assert.rejects(
    sendPassword(formKey),
    redirectTo("/login?passwordSetup=unavailable"),
  );
  assert.equal(adminGetUser.mock.callCount(), 0);
  assert.equal(lockUserByCognitoSub.mock.callCount(), 0);
  assert.equal(cookieJar.size, 0);
});

test("an expired AWS credential blocks first login and logs only a safe code", async (t) => {
  Object.assign(process.env, { NODE_ENV: "development" });
  const warn = t.mock.method(console, "warn", () => {});
  useCognitoRole("DOCTOR");
  enableChallengeAccount();
  const { formKey } = await openPasswordChallenge();
  respond.mock.mockImplementationOnce(async () => authResult());
  adminGetUser.mock.mockImplementationOnce(async () => {
    throw Object.assign(new Error("synthetic private provider detail"), {
      name: "ExpiredTokenException",
    });
  });
  await assert.rejects(
    sendPassword(formKey),
    redirectTo("/login?passwordSetup=unavailable"),
  );
  assert.equal(cookieJar.size, 0);
  assert.equal(revoke.mock.callCount(), 1);
  assert.deepEqual(
    warn.mock.calls.map(({ arguments: args }) => args),
    [
      [
        "Sign-in diagnostic",
        {
          stage: "AdminGetUser",
          status: "unavailable",
          code: "ExpiredTokenException",
        },
      ],
    ],
  );
  await signIn(authResult(), "/doctor/dashboard");
  assert.equal(respond.mock.callCount(), 1);
});

test("PostgreSQL failure allows a new sign-in without replaying the completed challenge", async () => {
  useCognitoRole("DOCTOR");
  enableChallengeAccount();
  const { formKey } = await openPasswordChallenge();
  respond.mock.mockImplementationOnce(async () => authResult());
  lockUserByCognitoSub.mock.mockImplementationOnce(async () => {
    throw Object.assign(new Error("Synthetic database failure"), {
      code: "ECONNREFUSED",
    });
  });
  await assert.rejects(
    sendPassword(formKey),
    redirectTo("/login?passwordSetup=unavailable"),
  );
  assert.equal(cookieJar.size, 0);
  await signIn(authResult(), "/doctor/dashboard");
  assert.equal(respond.mock.callCount(), 1);
});

test("a failed session cookie write clears partial writes and revokes issued tokens", async () => {
  enableChallengeAccount();
  const { formKey } = await openPasswordChallenge();
  respond.mock.mockImplementationOnce(async () => authResult());
  setCookie.mock.mockImplementation((name, value, options) => {
    if (name === cookieName("id") && value)
      throw new Error("Synthetic cookie failure");
    if (!value) cookieJar.delete(name);
    else cookieJar.set(name, { name, value, options });
  });
  await assert.rejects(
    sendPassword(formKey),
    redirectTo("/login?passwordSetup=unavailable"),
  );
  assert.equal(revoke.mock.callCount(), 1);
  assert.equal(cookieJar.size, 0);
  assert.equal(await getPasswordChallengeForm(), undefined);
});

test("login normalizes email and preserves the exact password without complexity rules", () => {
  assert.deepEqual(
    loginSchema.parse({ email: "  Patient@Example.TEST  ", password }),
    { email, password },
  );
  assert.equal(loginSchema.parse({ email, password: " " }).password, " ");
});

test("login returns inline errors for invalid email and missing password", async () => {
  const state = await submitLogin(
    { status: "idle" },
    form({ email: "invalid", password: "" }),
  );
  assert.equal(state.status, "error");
  assert.ok(state.fieldErrors?.email?.length);
  assert.ok(state.fieldErrors?.password?.length);
  assert.equal(initiate.mock.callCount(), 0);
});

test("login rejects role injection, duplicate fields, and files without sending them to Cognito", async () => {
  const withRole = form();
  withRole.append("role", "ADMIN");
  const duplicate = form();
  duplicate.append("email", email);
  const file = form();
  file.set("password", new File(["fixture"], "fixture.txt"));
  for (const data of [withRole, duplicate, file]) {
    const state = await submitLogin({ status: "idle" }, data);
    assert.equal(state.status, "error");
    assert.doesNotMatch(JSON.stringify(state), /ADMIN|fixture\.txt/);
  }
  assert.equal(initiate.mock.callCount(), 0);
});

test("login handles Next metadata and establishes a session using the correct password auth payload", async () => {
  const data = form();
  data.append("$ACTION_REF_1", "framework-metadata");
  initiate.mock.mockImplementationOnce(async () => authResult());
  await assert.rejects(
    submitLogin({ status: "idle" }, data),
    redirectTo("/patient/dashboard"),
  );
  const [[command]] = initiate.mock.calls.map(({ arguments: args }) => args);
  assert.ok(command instanceof InitiateAuthCommand);
  assert.deepEqual(command.input, {
    ClientId: config.clientId,
    AuthFlow: "USER_PASSWORD_AUTH",
    AuthParameters: {
      USERNAME: email,
      PASSWORD: password,
      SECRET_HASH: "FKkVOYCZuvMklqCOa74z6+dX7k+esC0oyd7uvnv7PVU=",
    },
  });
  assert.deepEqual(await getSession(), authenticatedSession);
});

for (const [label, Exception, status] of [
  ["wrong password", NotAuthorizedException, "invalid-credentials"],
  ["unknown account", UserNotFoundException, "invalid-credentials"],
  ["unconfirmed account", UserNotConfirmedException, "verify-email"],
  [
    "required password reset",
    PasswordResetRequiredException,
    "password-reset-required",
  ],
  ["invalid parameters", InvalidParameterException, "invalid-parameters"],
  ["throttling", TooManyRequestsException, "rate-limited"],
  ["internal error", InternalErrorException, "unavailable"],
] as const) {
  test(`login safely handles ${label}`, async () => {
    const fail = async () => {
      throw new Exception(errorMetadata);
    };
    initiate.mock.mockImplementation(fail);
    assert.deepEqual(await authenticateWithPassword({ email, password }), {
      status,
    });
    const state = await submitLogin({ status: "idle" }, form());
    assert.equal(state.status, "error");
    if (
      [
        "invalid-credentials",
        "verify-email",
        "password-reset-required",
        "invalid-parameters",
      ].includes(status)
    )
      assert.equal(state.message, signInFailure);
    assert.doesNotMatch(JSON.stringify(state), /synthetic-private/);
    assert.equal(cookieJar.size, 0);
  });
}

test("login hides unexpected runtime errors", async () => {
  initiate.mock.mockImplementationOnce(async () => {
    throw new Error(errorMetadata.message);
  });
  const state = await submitLogin({ status: "idle" }, form());
  assert.equal(state.status, "error");
  assert.doesNotMatch(JSON.stringify(state), /synthetic-private/);
  assert.equal(cookieJar.size, 0);
});

for (const ChallengeName of [
  ChallengeNameType.NEW_PASSWORD_REQUIRED,
  ChallengeNameType.SMS_MFA,
  ChallengeNameType.SOFTWARE_TOKEN_MFA,
]) {
  test(`login rejects the ${ChallengeName} challenge even when tokens are present`, async () => {
    initiate.mock.mockImplementationOnce(async () => ({
      ...authResult(),
      ChallengeName,
      Session: "synthetic-private-challenge",
    }));
    const state = await submitLogin({ status: "idle" }, form());
    assert.equal(state.status, "error");
    assert.match(state.message, /additional step/);
    assert.doesNotMatch(JSON.stringify(state), /synthetic-private/);
    assert.equal(cookieJar.size, 0);
  });
}

test("login fails safely on missing configuration, missing signing key, and incomplete results", async () => {
  getCognitoConnection.mock.mockImplementationOnce(() => null);
  assert.deepEqual(await authenticateWithPassword({ email, password }), {
    status: "unavailable",
  });
  delete process.env.AUTH_SESSION_SECRET;
  assert.equal((await submitLogin({ status: "idle" }, form())).status, "error");
  assert.equal(initiate.mock.callCount(), 0);
  process.env.AUTH_SESSION_SECRET = "ab".repeat(32);
  for (const result of [
    {},
    { AuthenticationResult: { AccessToken: access(), IdToken: id() } },
  ]) {
    initiate.mock.mockImplementationOnce(async () => result);
    assert.deepEqual(await authenticateWithPassword({ email, password }), {
      status: "invalid-response",
    });
  }
  assert.equal(cookieJar.size, 0);
});

test("login, renewal and logout reject missing or opaque origins without mutating cookies", async () => {
  await signIn();
  setCookie.mock.resetCalls();
  for (const origin of ["", "null"]) {
    requestHeaders.set("origin", origin);
    assert.equal(
      (await submitLogin({ status: "idle" }, form())).status,
      "error",
    );
    assert.equal(await renewSessionAction(), "unavailable");
    await assert.rejects(submitLogout(), redirectTo("/login"));
  }
  assert.equal(initiate.mock.callCount(), 1);
  assert.equal(revoke.mock.callCount(), 0);
  assert.equal(setCookie.mock.callCount(), 0);
});

test("the login page renders links, autocomplete fields and an accessible password toggle", () => {
  const markup = renderWithAppRouter(createElement(LoginPage));
  for (const expected of [
    /Welcome back/,
    /data-destination="\/register"/,
    /data-destination="\/verify-email"/,
    /autoComplete="username"/i,
    /autoComplete="current-password"/i,
    /aria-label="Show password"/,
  ])
    assert.match(markup, expected);
});

test("real JWT verification accepts both signed token types and caches JWKS", async () => {
  const verify = createCognitoTokenVerifier(config);
  const now = epochSeconds();
  const accessToken = access({ exp: now + 300 });
  const idToken = id({ exp: now + 600 });
  for (let attempt = 0; attempt < 2; attempt++)
    assert.deepEqual(await verify(accessToken, idToken), {
      status: "verified",
      identity,
      username: "synthetic-user",
      groups: ["PATIENT"],
      canCheckSession: true,
      accessExpiresAt: now + 300,
      idExpiresAt: now + 600,
    });
  assert.equal(jwksFetch.mock.callCount(), 1);
});

for (const [label, accessToken, idToken, status] of [
  ["invalid signature", () => access({}, true), id, "invalid"],
  [
    "wrong issuer",
    () => access({ iss: issuer.replace("SyntheticPool", "OtherPool") }),
    id,
    "invalid",
  ],
  ["wrong access client", () => access({ client_id: "other" }), id, "invalid"],
  ["wrong ID client", access, () => id({ aud: "other" }), "invalid"],
  ["wrong token type", id, id, "invalid"],
  [
    "expired access token for another client",
    () => access({ exp: epochSeconds() - 1, client_id: "other" }),
    id,
    "invalid",
  ],
  [
    "expired ID token supplied as access token",
    () => id({ exp: epochSeconds() - 1 }),
    id,
    "invalid",
  ],
  [
    "expired access token",
    () => access({ exp: epochSeconds() - 1 }),
    id,
    "expired",
  ],
  [
    "expired ID token",
    access,
    () => id({ exp: epochSeconds() - 1 }),
    "expired",
  ],
  ["missing expiry", () => access({ exp: undefined }), id, "invalid"],
  ["missing subject", () => access({ sub: undefined }), id, "invalid"],
  [
    "mismatched subjects",
    access,
    () => id({ sub: "different-sub" }),
    "invalid",
  ],
  ["missing email", access, () => id({ email: undefined }), "unverified-email"],
  [
    "missing email verification",
    access,
    () => id({ email_verified: undefined }),
    "unverified-email",
  ],
  [
    "unverified email",
    access,
    () => id({ email_verified: false }),
    "unverified-email",
  ],
  ["malformed token", () => "not-a-jwt", id, "invalid"],
] as const) {
  test(`real JWT verification rejects ${label}`, async () => {
    assert.deepEqual(
      await createCognitoTokenVerifier(config)(accessToken(), idToken()),
      { status },
    );
  });
}

test("JWT verification treats temporary JWKS fetch failure as unavailable", async () => {
  jwksFetch.mock.mockImplementationOnce(async (uri) => {
    throw new FetchError(uri, "synthetic outage");
  });
  assert.deepEqual(await createCognitoTokenVerifier(config)(access(), id()), {
    status: "unavailable",
  });
});

test("invalid or unverified JWTs cannot reach synchronization or establish a session", async () => {
  for (const response of [
    {
      AccessToken: access({}, true),
      IdToken: id(),
      RefreshToken: refreshToken,
    },
    {
      AccessToken: access(),
      IdToken: id({ email_verified: false }),
      RefreshToken: refreshToken,
    },
    {
      AccessToken: access(),
      IdToken: id({ sub: "395b8f88-2837-4199-abcb-320e8e150a3a" }),
      RefreshToken: refreshToken,
    },
  ]) {
    initiate.mock.mockImplementationOnce(async () => authResult(response));
    assert.equal(
      (await submitLogin({ status: "idle" }, form())).status,
      "error",
    );
    assert.equal(cookieJar.size, 0);
    assert.equal(lockUserByCognitoSub.mock.callCount(), 0);
  }
});

test("production cookies use host-only, HTTP-only, Secure and Lax attributes with bounded expiries", async () => {
  Object.assign(process.env, { NODE_ENV: "production" });
  const now = epochSeconds();
  await signIn(
    authResult({
      AccessToken: access({ exp: now + 300 }),
      IdToken: id({ exp: now + 7200 }),
      RefreshToken: refreshToken,
    }),
  );
  assert.equal(cookieJar.size, 4);
  for (const { name, options } of cookieJar.values()) {
    assert.match(name, /^__Host-dms-/);
    assert.equal(options.httpOnly, true);
    assert.equal(options.secure, true);
    assert.equal(options.sameSite, "lax");
    assert.equal(options.path, "/");
    assert.equal(options.domain, undefined);
  }
  assert.equal(
    getCookie("access").options.expires?.getTime(),
    (now + 300) * 1000,
  );
  const idExpiry = getCookie("id").options.expires?.getTime() ?? 0;
  assert.ok(
    idExpiry >= (now + 3600) * 1000 &&
      idExpiry <= (epochSeconds() + 3600) * 1000,
  );
  const refreshExpiry = getCookie("refresh").options.expires?.getTime() ?? 0;
  assert.equal(getCookie("session").options.expires?.getTime(), refreshExpiry);
  assert.ok(
    refreshExpiry >= (now + REFRESH_LIFETIME) * 1000 &&
      refreshExpiry <= (epochSeconds() + REFRESH_LIFETIME) * 1000,
  );
});

test("development cookies omit Secure and oversized cookies fail before writing", async () => {
  for (const result of [
    {
      AccessToken: access({ extra: "x".repeat(4000) }),
      IdToken: id(),
      RefreshToken: refreshToken,
    },
    {
      AccessToken: access({ extra: "x".repeat(2200) }),
      IdToken: id({ extra: "x".repeat(2200) }),
      RefreshToken: refreshToken,
    },
  ]) {
    initiate.mock.mockImplementationOnce(async () => authResult(result));
    assert.equal(
      (await submitLogin({ status: "idle" }, form())).status,
      "error",
    );
    assert.equal(setCookie.mock.callCount(), 0);
  }
  await signIn();
  assert.equal(getCookie("access").options.secure, false);
});

test("the account read is anonymous without cookies and redirects to login", async () => {
  assert.deepEqual(await getSession(), { status: "signed-out" });
  await assert.rejects(AccountDetails(), redirectTo("/login"));
});

test("the account shows verified email and database profile, Cognito role and enablement without session identifiers", async () => {
  await signIn();
  const markup = renderWithAppRouter(await AccountDetails());
  for (const expected of [
    "Signed in",
    applicationUser.fullName,
    email,
    "Verified",
    "PATIENT",
    "Enabled",
  ])
    assert.ok(markup.includes(expected), expected);
  for (const secret of [
    sub,
    applicationUser.id,
    "ADMIN",
    refreshToken,
    getCookie("access").value,
    getCookie("id").value,
    getCookie("session").value,
  ])
    assert.equal(markup.includes(secret), false);
  assert.equal(setCookie.mock.callCount(), 4);
});

test("first login synchronizes the verified identity before writing cookies", async () => {
  lockUserByCognitoSub.mock.mockImplementationOnce(async () => undefined);
  createProfile.mock.mockImplementationOnce(async (claims) => {
    assert.deepEqual(claims, {
      cognitoSub: sub,
      fullName: identity.name,
    });
    assert.equal(setCookie.mock.callCount(), 0);
    return { ...applicationUser, ...claims };
  });
  await signIn();
  assert.equal(createProfile.mock.callCount(), 1);
  assert.deepEqual(ensurePatientProfile.mock.calls[0]?.arguments, [
    applicationUser.id,
  ]);
  assert.equal(setCookie.mock.callCount(), 4);
});

for (const groups of [
  undefined,
  [],
  ["custom-group"],
  ["PATIENT", "ADMIN"],
  ["PATIENT", 123],
  "PATIENT",
]) {
  test(`sign-in denies invalid application groups ${JSON.stringify(groups)}`, async () => {
    initiate.mock.mockImplementationOnce(async () =>
      authResult({
        AccessToken: access({ "cognito:groups": groups }),
        IdToken: id(),
        RefreshToken: refreshToken,
      }),
    );
    assert.equal(
      (await submitLogin({ status: "idle" }, form())).status,
      "error",
    );
    assert.equal(getUser.mock.callCount(), 0);
    assert.equal(listGroups.mock.callCount(), 0);
    assert.equal(addToGroup.mock.callCount(), 0);
    assert.equal(lockUserByCognitoSub.mock.callCount(), 0);
    assert.equal(cookieJar.size, 0);
  });
}

function markPublicRegistration(overrides = {}) {
  const attributes = [
    { Name: "sub", Value: sub },
    { Name: "email", Value: email },
    { Name: "email_verified", Value: "true" },
    { Name: "custom:dms_public_signup", Value: "v1" },
  ];
  getUser.mock.mockImplementation(async () => ({
    Username: "synthetic-user",
    UserAttributes: attributes,
  }));
  adminGetUser.mock.mockImplementation(async () => ({
    Username: "synthetic-user",
    Enabled: true,
    UserStatus: "CONFIRMED",
    UserAttributes: attributes,
    ...overrides,
  }));
}

function grouplessResponse() {
  return authResult({
    AccessToken: access({ "cognito:groups": undefined }),
    IdToken: id(),
    RefreshToken: refreshToken,
  });
}

test("verified public registration gets the fixed patient group and a freshly verified session", async () => {
  markPublicRegistration();
  adminGetUser.mock.mockImplementationOnce(async () => ({
    Username: "synthetic-user",
    Enabled: true,
    UserStatus: "UNCONFIRMED",
    UserAttributes: [
      { Name: "sub", Value: sub },
      { Name: "email", Value: email },
    ],
  }));
  confirm.mock.mockImplementationOnce(async () => {
    assert.equal(addToGroup.mock.callCount(), 0);
    return { Session: "synthetic-verification-session" };
  });
  listGroups.mock.mockImplementationOnce(async () => ({ Groups: [] }));
  addToGroup.mock.mockImplementation(async () => ({}));
  const confirmation = form({ email, code: "001234" });
  assert.deepEqual(await submitEmailConfirmation(confirmation), {
    status: "verified",
  });
  assert.equal(
    confirm.mock.calls[0]?.arguments[0].input.Username,
    "synthetic-user",
  );
  assert.equal(completeProvisioning.mock.callCount(), 1);
  assert.equal(cookieJar.size, 0);

  assert.deepEqual(addToGroup.mock.calls[0]?.arguments[0].input, {
    GroupName: "PATIENT",
    UserPoolId: config.userPoolId,
    Username: "synthetic-user",
  });
  const freshAccess = access();
  await signIn(
    authResult({
      AccessToken: freshAccess,
      IdToken: id(),
      RefreshToken: refreshToken,
    }),
  );
  assert.equal(
    initiate.mock.calls[0]?.arguments[0].input.AuthFlow,
    "USER_PASSWORD_AUTH",
  );
  assert.equal(listGroups.mock.callCount(), 3);
  assert.equal(getCookie("access").value, freshAccess);
  assert.equal(ensurePatientProfile.mock.callCount(), 1);
});

test("a marked registration with an existing patient membership retries without adding a group", async () => {
  markPublicRegistration();
  initiate.mock.mockImplementationOnce(async () => grouplessResponse());
  assert.equal(
    (await submitPatientSetupRetry({ status: "idle" }, form())).status,
    "ready",
  );
  assert.equal(addToGroup.mock.callCount(), 0);
  assert.equal(cookieJar.size, 0);
  await signIn();
  assert.equal(ensurePatientProfile.mock.callCount(), 1);
});

test("a marked registration with a privileged group on a later page cannot be provisioned", async () => {
  markPublicRegistration();
  listGroups.mock.mockImplementation(async ({ input }) =>
    input.NextToken
      ? { Groups: [{ GroupName: "DOCTOR" }] }
      : { Groups: [], NextToken: "next-page" },
  );
  initiate.mock.mockImplementationOnce(async () => grouplessResponse());
  assert.equal(
    (await submitPatientSetupRetry({ status: "idle" }, form())).status,
    "error",
  );
  assert.equal(listGroups.mock.callCount(), 2);
  assert.equal(addToGroup.mock.callCount(), 0);
  assert.equal(ensurePatientProfile.mock.callCount(), 0);
  assert.equal(cookieJar.size, 0);
});

test("a disabled marked registration cannot be assigned a patient group", async () => {
  markPublicRegistration({ Enabled: false });
  initiate.mock.mockImplementationOnce(async () => grouplessResponse());
  assert.equal(
    (await submitPatientSetupRetry({ status: "idle" }, form())).status,
    "error",
  );
  assert.equal(listGroups.mock.callCount(), 0);
  assert.equal(addToGroup.mock.callCount(), 0);
  assert.equal(cookieJar.size, 0);
});

test("a successful assignment with stale sign-in claims denies access and can use a fresh sign-in", async () => {
  markPublicRegistration();
  listGroups.mock.mockImplementationOnce(async () => ({ Groups: [] }));
  addToGroup.mock.mockImplementation(async () => ({}));
  initiate.mock.mockImplementation(async () => grouplessResponse());
  assert.equal(
    (await submitPatientSetupRetry({ status: "idle" }, form())).status,
    "ready",
  );
  assert.equal((await submitLogin({ status: "idle" }, form())).status, "error");
  assert.equal(addToGroup.mock.callCount(), 1);
  assert.equal(ensurePatientProfile.mock.callCount(), 0);
  assert.equal(cookieJar.size, 0);

  await signIn();
  assert.equal(addToGroup.mock.callCount(), 1);
  assert.equal(ensurePatientProfile.mock.callCount(), 1);
});

function retryPatientSetup() {
  return submitPatientSetupRetry({ status: "idle" }, form());
}

for (const [label, settings] of [
  ["unconfirmed", { UserStatus: "UNCONFIRMED" }],
  ["noncanonical username", { Username: "different-user" }],
  [
    "another subject",
    {
      UserAttributes: [
        { Name: "sub", Value: otherProviderId },
        { Name: "email", Value: email },
        { Name: "email_verified", Value: "true" },
        { Name: "custom:dms_public_signup", Value: "v1" },
      ],
    },
  ],
  [
    "forged marker",
    {
      UserAttributes: [
        { Name: "sub", Value: sub },
        { Name: "email", Value: email },
        { Name: "email_verified", Value: "true" },
        { Name: "custom:dms_public_signup", Value: "browser-value" },
      ],
    },
  ],
] as const) {
  test(`patient setup rejects ${label}`, async () => {
    markPublicRegistration(settings);
    initiate.mock.mockImplementationOnce(async () => grouplessResponse());
    assert.equal((await retryPatientSetup()).status, "error");
    assert.equal(addToGroup.mock.callCount(), 0);
    assert.equal(completeProvisioning.mock.callCount(), 0);
    assert.equal(cookieJar.size, 0);
  });
}

test("verified password ownership cannot provision a group-less account without signup provenance", async () => {
  initiate.mock.mockImplementationOnce(async () => grouplessResponse());
  assert.equal((await retryPatientSetup()).status, "error");
  assert.equal(adminGetUser.mock.callCount(), 0);
  assert.equal(addToGroup.mock.callCount(), 0);
  assert.equal(cookieJar.size, 0);
});

for (const groups of [
  ["DOCTOR"],
  ["NUTRITIONIST"],
  ["ADMIN"],
  ["PATIENT", "ADMIN"],
]) {
  test(`patient setup preserves current groups ${groups.join(", ")}`, async () => {
    markPublicRegistration();
    initiate.mock.mockImplementationOnce(async () => grouplessResponse());
    listGroups.mock.mockImplementation(async () => ({
      Groups: groups.map((GroupName) => ({ GroupName })),
    }));
    assert.equal((await retryPatientSetup()).status, "error");
    assert.equal(addToGroup.mock.callCount(), 0);
    assert.equal(completeProvisioning.mock.callCount(), 0);
    assert.equal(cookieJar.size, 0);
  });
}

function mockPendingPatient() {
  markPublicRegistration();
  let assigned = false;
  initiate.mock.mockImplementation(async () => grouplessResponse());
  listGroups.mock.mockImplementation(async () => ({
    Groups: assigned
      ? [{ GroupName: "PATIENT" }, { GroupName: "other" }]
      : [{ GroupName: "other" }],
  }));
  addToGroup.mock.mockImplementation(async () => {
    assigned = true;
    return {};
  });
  return () => {
    assigned = true;
  };
}

test("an already-confirmed public signup provisions only the subject returned by SignUp", async () => {
  mockPendingPatient();
  signup.mock.mockImplementationOnce(async () => ({
    UserConfirmed: true,
    UserSub: sub,
  }));
  assert.deepEqual(
    await submitRegistration(
      { status: "idle" },
      form({
        fullName: "Synthetic Patient",
        email,
        password: "Synthetic!123",
        confirmPassword: "Synthetic!123",
      }),
    ),
    { status: "ready" },
  );
  assert.equal(adminGetUser.mock.calls[0]?.arguments[0].input.Username, sub);
  assert.equal(
    addToGroup.mock.calls[0]?.arguments[0].input.Username,
    "synthetic-user",
  );
  assert.equal(cookieJar.size, 0);
});

test("a throttled assignment can retry after confirmation without reusing the code", async (t) => {
  const warn = t.mock.method(console, "warn", () => {});
  mockPendingPatient();
  addToGroup.mock.mockImplementationOnce(async () => {
    throw new TooManyRequestsException(errorMetadata);
  });
  const data = form({ email, code: "001234" });
  assert.equal((await submitEmailConfirmation(data)).status, "setup-retry");
  assert.deepEqual(warn.mock.calls[0]?.arguments, [
    "Public patient provisioning",
    { stage: "admin-add-user-to-group", code: "TooManyRequestsException" },
  ]);
  confirm.mock.mockImplementationOnce(async () => {
    throw new NotAuthorizedException(errorMetadata);
  });
  assert.equal((await submitEmailConfirmation(data)).status, "error");
  assert.equal(completeProvisioning.mock.callCount(), 0);
  assert.equal((await retryPatientSetup()).status, "ready");
  assert.equal(addToGroup.mock.callCount(), 2);
  assert.equal(cookieJar.size, 0);
});

test("a failed administrative lookup can still confirm email and logs only the stage and code", async (t) => {
  const warn = t.mock.method(console, "warn", () => {});
  adminGetUser.mock.mockImplementationOnce(async () => {
    throw new NotAuthorizedException(errorMetadata);
  });
  assert.deepEqual(
    await submitEmailConfirmation(form({ email, code: "001234" })),
    {
      status: "setup-retry",
      message:
        "Email verified. Patient account setup is temporarily unavailable. Use Retry patient account setup below.",
    },
  );
  assert.deepEqual(
    warn.mock.calls.map(({ arguments: args }) => args),
    [
      [
        "Public patient provisioning",
        {
          stage: "pre-confirmation-admin-get-user",
          code: "NotAuthorizedException",
        },
      ],
    ],
  );
  assert.equal(addToGroup.mock.callCount(), 0);
});

test("concurrent eligible provisioning submits one group write and records completion once", async () => {
  mockPendingPatient();
  const results = await Promise.all([retryPatientSetup(), retryPatientSetup()]);
  assert.deepEqual(
    results.map(({ status }) => status),
    ["ready", "ready"],
  );
  assert.equal(addToGroup.mock.callCount(), 1);
  assert.equal(completeProvisioning.mock.callCount(), 1);
});

test("an interrupted Cognito response can still be verified and completed", async () => {
  const assign = mockPendingPatient();
  addToGroup.mock.mockImplementationOnce(async () => {
    assign();
    throw new Error("synthetic interrupted response");
  });
  assert.equal((await retryPatientSetup()).status, "ready");
  assert.equal(addToGroup.mock.callCount(), 1);
  assert.equal(completeProvisioning.mock.callCount(), 1);
});

test("a failed completion write can be retried without reassigning PATIENT", async () => {
  mockPendingPatient();
  completeProvisioning.mock.mockImplementationOnce(async () => {
    throw new Error("synthetic failed persistence");
  });
  assert.equal((await retryPatientSetup()).status, "error");
  assert.equal(cookieJar.size, 0);
  assert.equal((await retryPatientSetup()).status, "ready");
  assert.equal(addToGroup.mock.callCount(), 1);
  assert.equal(completeProvisioning.mock.callCount(), 2);
  listGroups.mock.mockImplementation(async () => ({ Groups: [] }));
  assert.equal((await retryPatientSetup()).status, "error");
  assert.equal(addToGroup.mock.callCount(), 1);
});

test("a disablement during assignment blocks completion", async () => {
  mockPendingPatient();
  const lookup = adminGetUser.mock.calls.length;
  addToGroup.mock.mockImplementationOnce(async () => {
    markPublicRegistration({ Enabled: false });
    return {};
  });
  assert.equal((await retryPatientSetup()).status, "error");
  assert.ok(adminGetUser.mock.callCount() >= lookup + 2);
  assert.equal(completeProvisioning.mock.callCount(), 0);
});

test("an administrator group change during assignment blocks completion and access", async () => {
  mockPendingPatient();
  addToGroup.mock.mockImplementationOnce(async () => {
    listGroups.mock.mockImplementation(async () => ({
      Groups: [{ GroupName: "PATIENT" }, { GroupName: "ADMIN" }],
    }));
    return {};
  });
  assert.equal((await retryPatientSetup()).status, "error");
  assert.equal(completeProvisioning.mock.callCount(), 0);
  initiate.mock.mockImplementationOnce(async () => authResult());
  assert.equal((await submitLogin({ status: "idle" }, form())).status, "error");
  assert.equal(cookieJar.size, 0);
});

test("generic login and token renewal never try to provision a marked account", async () => {
  markPublicRegistration();
  initiate.mock.mockImplementationOnce(async () => grouplessResponse());
  assert.equal((await submitLogin({ status: "idle" }, form())).status, "error");
  await signIn();
  expireShortCookies();
  initiate.mock.mockImplementationOnce(async () => grouplessResponse());
  assert.equal(await refreshSession(), "not-provisioned");
  assert.equal(adminGetUser.mock.callCount(), 0);
  assert.equal(addToGroup.mock.callCount(), 0);
});

test("current groups deny protected access on removal, ambiguity, and provider failure", async () => {
  await signIn();
  listGroups.mock.mockImplementation(async () => ({ Groups: [] }));
  await assert.rejects(
    requirePermission("account:view-own"),
    accessFailure("forbidden", 403),
  );

  listGroups.mock.mockImplementation(async ({ input }) =>
    input.NextToken
      ? { Groups: [{ GroupName: "ADMIN" }] }
      : { Groups: [{ GroupName: "PATIENT" }], NextToken: "next-page" },
  );
  await assert.rejects(
    requirePermission("account:view-own"),
    accessFailure("forbidden", 403),
  );

  listGroups.mock.mockImplementation(async () => {
    throw new Error("synthetic IAM failure");
  });
  await assert.rejects(
    requirePermission("account:view-own"),
    accessFailure("unavailable", 503),
  );
  assert.equal(findUserByCognitoSub.mock.callCount(), 0);
  assert.equal(cookieJar.size, 4);
});

test("fresh patient login denies missing or multiple current groups without restoring PATIENT", async () => {
  markPublicRegistration();
  for (const currentGroups of [[], ["PATIENT", "ADMIN"]]) {
    listGroups.mock.mockImplementationOnce(async () => ({
      Groups: currentGroups.map((GroupName) => ({ GroupName })),
    }));
    initiate.mock.mockImplementationOnce(async () => authResult());
    const result = await submitLogin(idle, form());
    assert.equal(result.status, "error");
    assert.equal(cookieJar.size, 0);
  }
  assert.equal(addToGroup.mock.callCount(), 0);
  assert.equal(lockUserByCognitoSub.mock.callCount(), 0);
});

test("a legacy administrator role grants no permissions and cannot replace Cognito", async () => {
  const legacyAdministrator = {
    ...applicationUser,
    role: "ADMIN",
    status: "ACTIVE",
  };
  lockUserByCognitoSub.mock.mockImplementation(async () => legacyAdministrator);
  findUserByCognitoSub.mock.mockImplementation(async () => legacyAdministrator);
  await signIn(
    authResult({
      AccessToken: access({ "cognito:groups": ["PATIENT", "custom-group"] }),
      IdToken: id(),
      RefreshToken: refreshToken,
    }),
  );
  await assert.rejects(
    requirePermission("users:manage"),
    accessFailure("forbidden", 403),
  );
  assert.equal((await requirePermission("account:view-own")).role, "PATIENT");
});

test("a newly profiled doctor is redirected without creating a patient profile", async () => {
  useCognitoRole("DOCTOR");
  lockUserByCognitoSub.mock.mockImplementationOnce(async () => undefined);
  await signIn(authResult(), "/doctor/dashboard");
  assert.equal(createProfile.mock.callCount(), 1);
  assert.equal(ensurePatientProfile.mock.callCount(), 0);
});

test("a signed-in identity without application provisioning receives a safe setup message", async () => {
  initiate.mock.mockImplementationOnce(async () =>
    authResult({
      AccessToken: access({ "cognito:groups": undefined }),
      IdToken: id(),
      RefreshToken: refreshToken,
    }),
  );
  assert.deepEqual(await submitLogin({ status: "idle" }, form()), {
    status: "error",
    message:
      "Your account is not set up for application access yet. If you registered as a patient, open Verify email to retry setup, or contact your account administrator.",
  });
  assert.equal(cookieJar.size, 0);
  assert.equal(createProfile.mock.callCount(), 0);
});

test("a forged ADMIN token cannot reach GetUser or profile resolution", async () => {
  initiate.mock.mockImplementationOnce(async () =>
    authResult({
      AccessToken: access({ "cognito:groups": ["ADMIN"] }, true),
      IdToken: id(),
      RefreshToken: refreshToken,
    }),
  );
  assert.equal((await submitLogin({ status: "idle" }, form())).status, "error");
  assert.equal(getUser.mock.callCount(), 0);
  assert.equal(lockUserByCognitoSub.mock.callCount(), 0);
  assert.equal(cookieJar.size, 0);
});

test("a signed access token without the exact GetUser scope cannot authorize sign-in", async () => {
  for (const scope of [
    undefined,
    "openid aws.cognito.signin.user.admin.extra",
  ]) {
    initiate.mock.mockImplementationOnce(async () =>
      authResult({
        AccessToken: access({ scope }),
        IdToken: id(),
        RefreshToken: refreshToken,
      }),
    );
    assert.deepEqual(await submitLogin({ status: "idle" }, form()), {
      status: "error",
      message: "Sign-in is temporarily unavailable. Try again later.",
    });
  }
  assert.equal(getUser.mock.callCount(), 0);
  assert.equal(lockUserByCognitoSub.mock.callCount(), 0);
  assert.equal(cookieJar.size, 0);
});

test("GetUser uses the verified access token for login, protected access, and renewal", async () => {
  const loginAccessToken = access();
  await signIn(
    authResult({
      AccessToken: loginAccessToken,
      IdToken: id(),
      RefreshToken: refreshToken,
    }),
  );
  assert.equal((await requirePermission("account:view-own")).role, "PATIENT");
  expireShortCookies();
  const renewedAccessToken = access({ exp: epochSeconds() + 299 });
  initiate.mock.mockImplementationOnce(async () =>
    authResult({
      AccessToken: renewedAccessToken,
      IdToken: id(),
      RefreshToken: refreshToken,
    }),
  );
  assert.equal(await renewSessionAction(), "authenticated");
  assert.deepEqual(
    getUser.mock.calls.map(({ arguments: [command] }) => command.input),
    [
      { AccessToken: loginAccessToken },
      { AccessToken: loginAccessToken },
      { AccessToken: renewedAccessToken },
    ],
  );
});

test("the SDK sends GetUser without resolving IAM credentials", async () => {
  let credentialLookups = 0;
  const accessToken = access();
  const client = new CognitoIdentityProviderClient({
    region: "us-east-1",
    credentials: async () => {
      credentialLookups += 1;
      throw new Error("IAM credentials are unavailable");
    },
    requestHandler: {
      async handle(request: { headers: Record<string, string>; body: string }) {
        assert.equal(request.headers.authorization, undefined);
        assert.equal(request.headers["x-amz-security-token"], undefined);
        assert.deepEqual(JSON.parse(request.body), {
          AccessToken: accessToken,
        });
        return {
          response: {
            statusCode: 200,
            headers: { "content-type": "application/x-amz-json-1.1" },
            body: Readable.from([
              Buffer.from(
                JSON.stringify({
                  Username: "synthetic-user",
                  UserAttributes: [{ Name: "sub", Value: sub }],
                }),
              ),
            ]),
          },
        };
      },
    },
  });
  try {
    const user = await client.send(
      new GetUserCommand({ AccessToken: accessToken }),
    );
    assert.equal(user.Username, "synthetic-user");
    assert.equal(credentialLookups, 0);
  } finally {
    client.destroy();
  }
});

test("a revoked access token is rejected even while its signature and membership are valid", async () => {
  await signIn();
  getUser.mock.mockImplementation(async () => {
    throw new NotAuthorizedException(errorMetadata);
  });
  await assert.rejects(
    requirePermission("account:view-own"),
    accessFailure("unauthenticated", 401),
  );
  await assert.rejects(renewSessionAction(), redirectTo("/login"));
  assert.equal(initiate.mock.callCount(), 1);
  assert.equal(cookieJar.size, 0);
});

for (const [cause, error] of [
  ["service error", new InternalErrorException(errorMetadata)],
  ["network failure", new Error("synthetic network failure")],
  ["throttling", new TooManyRequestsException(errorMetadata)],
] as const) {
  test(`a GetUser ${cause} blocks access and allows a later retry`, async () => {
    await signIn();
    getUser.mock.mockImplementationOnce(async () => {
      throw error;
    });
    await assert.rejects(
      requirePermission("account:view-own"),
      accessFailure("unavailable", 503),
    );
    assert.equal(findUserByCognitoSub.mock.callCount(), 0);
    assert.equal(cookieJar.size, 4);
    assert.equal((await requirePermission("account:view-own")).role, "PATIENT");
  });
}

test("the current Cognito identity must match the verified token subject", async () => {
  await signIn();
  getUser.mock.mockImplementationOnce(async () => ({
    Username: "synthetic-user",
    UserAttributes: [{ Name: "sub", Value: otherProfileId }],
  }));
  await assert.rejects(
    requirePermission("account:view-own"),
    accessFailure("forbidden", 403),
  );
  assert.equal(findUserByCognitoSub.mock.callCount(), 0);
});

test("a database failure during login revokes only the unused token and keeps existing cookies", async () => {
  await signIn();
  const previousCookies = [...cookieJar];
  setCookie.mock.resetCalls();
  lockUserByCognitoSub.mock.mockImplementationOnce(async () => {
    throw new Error("synthetic-private-db-detail");
  });
  const unusedRefreshToken = "synthetic-unused-refresh";
  initiate.mock.mockImplementationOnce(async () =>
    authResult({
      AccessToken: access(),
      IdToken: id(),
      RefreshToken: unusedRefreshToken,
    }),
  );
  const result = await submitLogin({ status: "idle" }, form());
  assert.deepEqual(result, {
    status: "error",
    message: "Sign-in is temporarily unavailable. Try again later.",
  });
  assert.equal(setCookie.mock.callCount(), 0);
  assert.deepEqual([...cookieJar], previousCookies);
  const command = revoke.mock.calls[0]?.arguments[0];
  assert.ok(command instanceof RevokeTokenCommand);
  assert.equal(command.input.Token, unusedRefreshToken);
  assert.equal(revoke.mock.callCount(), 1);
});

test("development sign-in diagnostics distinguish role lookup and database failures without provider details", async (t) => {
  Object.assign(process.env, { NODE_ENV: "development" });
  const warn = t.mock.method(console, "warn", () => {});
  initiate.mock.mockImplementation(async () => authResult());
  listGroups.mock.mockImplementationOnce(async () => {
    throw Object.assign(new Error("synthetic private provider detail"), {
      name: "AccessDeniedException",
    });
  });
  lockUserByCognitoSub.mock.mockImplementationOnce(async () => {
    throw new Error("synthetic private database detail");
  });

  const expected = {
    status: "error",
    message: "Sign-in is temporarily unavailable. Try again later.",
  };
  assert.deepEqual(await submitLogin(idle, form()), expected);
  listGroups.mock.mockImplementationOnce(async () => {
    throw Object.assign(new Error("synthetic private provider detail"), {
      code: "synthetic-private-code",
      name: "synthetic-private-name",
    });
  });
  assert.deepEqual(await submitLogin(idle, form()), expected);
  assert.deepEqual(await submitLogin(idle, form()), expected);
  assert.equal(cookieJar.size, 0);
  assert.deepEqual(
    warn.mock.calls.map(({ arguments: args }) => args),
    [
      [
        "Sign-in diagnostic",
        {
          stage: "AdminListGroupsForUser",
          status: "unavailable",
          code: "AccessDeniedException",
        },
      ],
      [
        "Sign-in diagnostic",
        {
          stage: "AdminListGroupsForUser",
          status: "unavailable",
          code: "UNKNOWN_ERROR",
        },
      ],
      [
        "Sign-in diagnostic",
        {
          stage: "PostgreSQL profile synchronization",
          status: "database-error",
        },
      ],
    ],
  );
});

test("a disabled Cognito user cannot establish new cookies", async () => {
  disableAccount();
  initiate.mock.mockImplementationOnce(async () => authResult());
  assert.deepEqual(await submitLogin({ status: "idle" }, form()), {
    status: "error",
    message:
      "We could not sign you in to the application. Contact your account administrator for help.",
  });
  assert.equal(setCookie.mock.callCount(), 0);
  assert.equal(lockUserByCognitoSub.mock.callCount(), 0);
});

test("protected access and renewal check for disablement even when both JWTs are valid", async () => {
  await signIn();
  assert.deepEqual(await getSession(), authenticatedSession);
  disableAccount();
  assert.deepEqual(await getSession(), { status: "signed-out" });
  await assert.rejects(AccountDetails(), redirectTo("/login"));
  await assert.rejects(renewSessionAction(), redirectTo("/login"));
  assert.equal(initiate.mock.callCount(), 1);
  assert.equal(cookieJar.size, 0);
});

test("a re-enabled account rejects its revoked session and can sign in with fresh tokens", async () => {
  useCognitoRole("DOCTOR");
  const revokedAccess = access({ jti: "before-disablement" });
  await signIn(
    authResult({
      AccessToken: revokedAccess,
      IdToken: id(),
      RefreshToken: refreshToken,
    }),
    "/doctor/dashboard",
  );
  const revokedCookies = [...cookieJar];

  disableAccount();
  await assert.rejects(DoctorDashboardPage(), redirectTo("/login"));

  // Simulate Cognito accepting fresh sign-ins after re-enablement while
  // continuing to reject tokens issued before disablement.
  const providerRejection = () =>
    new NotAuthorizedException({
      ...errorMetadata,
      message: "Synthetic session revoked",
    });
  getUser.mock.mockImplementation(async (command) => {
    if (command.input.AccessToken === revokedAccess) throw providerRejection();
    return {
      Username: "synthetic-user",
      UserAttributes: [{ Name: "sub", Value: sub }],
    };
  });
  for (const [name, cookie] of revokedCookies) cookieJar.set(name, cookie);
  await assert.rejects(DoctorDashboardPage(), redirectTo("/login"));
  expireShortCookies();
  initiate.mock.mockImplementationOnce(async (command) => {
    assert.equal(command.input.AuthFlow, "REFRESH_TOKEN_AUTH");
    assert.equal(command.input.AuthParameters?.REFRESH_TOKEN, refreshToken);
    throw providerRejection();
  });
  await assert.rejects(renewSessionAction(), redirectTo("/login"));
  assert.equal(cookieJar.size, 0);

  await signIn(
    authResult({
      AccessToken: access({ jti: "after-re-enablement" }),
      IdToken: id(),
      RefreshToken: "synthetic-fresh-refresh",
    }),
    "/doctor/dashboard",
  );
  assert.match(
    renderWithAppRouter(await DoctorDashboardPage()),
    /Doctor dashboard/,
  );
});

for (const status of ["missing-user", "database-unavailable"] as const) {
  test(`renewal after JWT expiry handles ${status} without writing cookies or recreating the account`, async () => {
    await signIn();
    expireShortCookies();
    const previousCookies = [...cookieJar];
    setCookie.mock.resetCalls();
    findUserByCognitoSub.mock.mockImplementationOnce(async () => {
      if (status === "database-unavailable")
        throw Object.assign(new Error("synthetic-private-db-detail"), {
          code: "ECONNREFUSED",
        });
      return undefined;
    });
    initiate.mock.mockImplementationOnce(async () => authResult());
    assert.equal(await refreshSession(), status);
    assert.equal(setCookie.mock.callCount(), 0);
    assert.deepEqual([...cookieJar], previousCookies);
    assert.equal(lockUserByCognitoSub.mock.callCount(), 1);
    assert.equal(createProfile.mock.callCount(), 0);
    if (status === "database-unavailable") {
      initiate.mock.mockImplementationOnce(async () => authResult());
      assert.equal(await renewSessionAction(), "authenticated");
    }
  });
}

test("protected access gives a safe response during a database outage and preserves cookies", async () => {
  await signIn();
  findUserByCognitoSub.mock.mockImplementation(async () => {
    throw Object.assign(new Error("synthetic-private-db-detail"), {
      code: "57P01",
    });
  });
  assert.deepEqual(await getSession(), { status: "database-unavailable" });
  const markup = renderWithAppRouter(await AccountDetails());
  assert.match(markup, /Your session could not be checked/);
  assert.doesNotMatch(
    markup,
    /synthetic-private-db-detail|patient@example\.test|Established Patient Name/,
  );
  assert.equal(setCookie.mock.callCount(), 4);
});

for (const name of ["access", "id", "refresh", "session"] as const) {
  test(`a tampered ${name} cookie is rejected without attempting refresh`, async () => {
    await signIn();
    getCookie(name).value += "x";
    assert.deepEqual(await getSession(), { status: "signed-out" });
    await assert.rejects(renewSessionAction(), redirectTo("/login"));
    assert.equal(initiate.mock.callCount(), 1);
    assert.equal(cookieJar.size, 0);
  });
}

test("a missing signed subject prevents refresh even when the refresh token is present", async () => {
  await signIn();
  expireShortCookies();
  cookieJar.delete(cookieName("session"));
  assert.deepEqual(await getSession(), { status: "signed-out" });
  await assert.rejects(renewSessionAction(), redirectTo("/login"));
  assert.equal(initiate.mock.callCount(), 1);
});

test("an expired absolute refresh deadline prevents renewal and clears cookies on POST", async (t) => {
  t.mock.timers.enable({ apis: ["Date"] });
  await signIn();
  t.mock.timers.setTime(getCookie("refresh").options.expires?.getTime() ?? 0);
  assert.deepEqual(await getSession(), { status: "signed-out" });
  await assert.rejects(renewSessionAction(), redirectTo("/login"));
  assert.equal(initiate.mock.callCount(), 1);
  assert.equal(cookieJar.size, 0);
});

test("refresh from missing short-lived cookies hashes the verified sub, preserves refresh token and deadline, and does not loop", async () => {
  await signIn();
  const originalExpiry = getCookie("refresh").options.expires?.getTime();
  expireShortCookies();
  assert.deepEqual(await getSession(), { status: "renewable" });
  assert.match(
    renderWithAppRouter(await AccountDetails()),
    /Restoring your session/,
  );
  assert.equal(initiate.mock.callCount(), 1);
  const accessToken = access({ jti: "renewed-access" });
  initiate.mock.mockImplementationOnce(async () => ({
    AuthenticationResult: { AccessToken: accessToken, IdToken: id() },
  }));
  assert.equal(await renewSessionAction(), "authenticated");
  const command = initiate.mock.calls[1]?.arguments[0];
  assert.ok(command instanceof InitiateAuthCommand);
  assert.deepEqual(command.input, {
    ClientId: config.clientId,
    AuthFlow: "REFRESH_TOKEN_AUTH",
    AuthParameters: {
      REFRESH_TOKEN: refreshToken,
      SECRET_HASH: "NjPmCewW00nX61Ya2Jui4hz20jENz70Y7tdtYp/80Ko=",
    },
  });
  assert.equal(getCookie("access").value, accessToken);
  assert.equal(getCookie("refresh").value, refreshToken);
  assert.equal(getCookie("refresh").options.expires?.getTime(), originalExpiry);
  assert.equal(getCookie("session").options.expires?.getTime(), originalExpiry);
  assert.deepEqual(await getSession(), authenticatedSession);
  assert.equal(await renewSessionAction(), "authenticated");
  assert.equal(initiate.mock.callCount(), 2);
});

for (const token of ["access", "id"] as const) {
  test(`a genuine expired ${token} JWT is renewable while the other JWT is still valid`, async (t) => {
    t.mock.timers.enable({ apis: ["Date"] });
    const now = epochSeconds();
    await signIn(
      authResult({
        AccessToken: access({ exp: now + (token === "access" ? 30 : 600) }),
        IdToken: id({ exp: now + (token === "id" ? 30 : 600) }),
        RefreshToken: refreshToken,
      }),
    );
    t.mock.timers.setTime((now + 31) * 1000);
    assert.deepEqual(await getSession(), { status: "renewable" });
    initiate.mock.mockImplementationOnce(async () => authResult());
    assert.equal(await renewSessionAction(), "authenticated");
    assert.equal(initiate.mock.callCount(), 2);
  });
}

for (const label of ["invalid", "revoked"]) {
  test(`a refresh token marked ${label} ends the local session without repeated Cognito calls`, async () => {
    await signIn();
    expireShortCookies();
    initiate.mock.mockImplementationOnce(async () => {
      throw new NotAuthorizedException({ ...errorMetadata, message: label });
    });
    await assert.rejects(renewSessionAction(), redirectTo("/login"));
    await assert.rejects(renewSessionAction(), redirectTo("/login"));
    assert.equal(initiate.mock.callCount(), 2);
    assert.equal(cookieJar.size, 0);
  });
}

test("a temporary refresh failure preserves the existing cookies for an explicit retry", async () => {
  await signIn();
  expireShortCookies();
  const metadata = getCookie("session").value;
  setCookie.mock.resetCalls();
  initiate.mock.mockImplementationOnce(async () => {
    throw new InternalErrorException(errorMetadata);
  });
  assert.equal(await renewSessionAction(), "unavailable");
  assert.equal(setCookie.mock.callCount(), 0);
  assert.equal(getCookie("session").value, metadata);
  initiate.mock.mockImplementationOnce(async () => authResult());
  assert.equal(await renewSessionAction(), "authenticated");
});

test("concurrent renewals preserve a bound session and the original refresh deadline", async () => {
  await signIn();
  expireShortCookies();
  const originalRefresh = getCookie("refresh");
  setCookie.mock.resetCalls();
  let finishFirstRenewal = () => {};
  let reportFirstRenewalStarted = () => {};
  const firstRenewalStarted = new Promise<void>((resolve) => {
    reportFirstRenewalStarted = resolve;
  });
  const firstRenewalGate = new Promise<void>((resolve) => {
    finishFirstRenewal = resolve;
  });
  initiate.mock.mockImplementationOnce(async () => {
    reportFirstRenewalStarted();
    await firstRenewalGate;
    return authResult({
      AccessToken: access(),
      IdToken: id(),
      RefreshToken: refreshToken,
    });
  });
  const firstRenewal = renewSessionAction();
  await firstRenewalStarted;
  initiate.mock.mockImplementationOnce(async () =>
    authResult({
      AccessToken: access({ exp: epochSeconds() + 299 }),
      IdToken: id(),
      RefreshToken: refreshToken,
    }),
  );
  try {
    assert.equal(await renewSessionAction(), "authenticated");
  } finally {
    finishFirstRenewal();
  }
  assert.equal(await firstRenewal, "authenticated");
  assert.deepEqual(getCookie("refresh"), originalRefresh);
  assert.equal(
    setCookie.mock.calls.some(
      ({ arguments: [name] }) => name === cookieName("refresh"),
    ),
    false,
  );
  assert.deepEqual(await getSession(), authenticatedSession);
});

test("renewal does not reissue an unchanged refresh cookie after concurrent logout", async () => {
  await signIn();
  expireShortCookies();
  initiate.mock.mockImplementationOnce(async () => {
    await assert.rejects(submitLogout(), redirectTo("/login"));
    return authResult();
  });
  assert.equal(await renewSessionAction(), "authenticated");
  assert.equal(cookieJar.has(cookieName("refresh")), false);
  assert.deepEqual(await getSession(), { status: "signed-out" });
});

test("renewal binds a replacement refresh token to the original absolute deadline", async () => {
  await signIn();
  expireShortCookies();
  const expiry = getCookie("refresh").options.expires.getTime();
  const replacement = "synthetic-replacement-refresh";
  initiate.mock.mockImplementationOnce(async () =>
    authResult({
      AccessToken: access(),
      IdToken: id(),
      RefreshToken: replacement,
    }),
  );
  assert.equal(await renewSessionAction(), "authenticated");
  assert.equal(getCookie("refresh").value, replacement);
  assert.equal(getCookie("refresh").options.expires.getTime(), expiry);
  assert.deepEqual(await getSession(), authenticatedSession);
});

test("renewal rejects a changed subject and incomplete provider results", async () => {
  for (const result of [
    {
      AccessToken: access({ sub: "other-user" }),
      IdToken: id({ sub: "other-user" }),
    },
    { AccessToken: access() },
    { AccessToken: access(), IdToken: id(), RefreshToken: 123 },
  ]) {
    await signIn();
    expireShortCookies();
    initiate.mock.mockImplementationOnce(async () => ({
      AuthenticationResult: result,
    }));
    await assert.rejects(renewSessionAction(), redirectTo("/login"));
    assert.equal(cookieJar.size, 0);
  }
});

test("logout revokes the current refresh token, clears all cookies, and redirects to login", async () => {
  await signIn();
  setCookie.mock.resetCalls();
  await assert.rejects(submitLogout(), redirectTo("/login"));
  const command = revoke.mock.calls[0]?.arguments[0];
  assert.ok(command instanceof RevokeTokenCommand);
  assert.deepEqual(command.input, {
    Token: refreshToken,
    ClientId: config.clientId,
    ClientSecret: config.clientSecret,
  });
  assert.equal(cookieJar.size, 0);
  assert.equal(setCookie.mock.callCount(), 4);
  for (const { arguments: args } of setCookie.mock.calls) {
    assert.equal(args[1], "");
    assert.equal(args[2].expires.getTime(), 0);
    assert.equal(args[2].path, "/");
  }
  await assert.rejects(submitLogout(), redirectTo("/login"));
  assert.equal(revoke.mock.callCount(), 1);
});

test("logout still clears local cookies when revocation fails or the refresh token is missing", async () => {
  await signIn();
  expireShortCookies();
  revoke.mock.mockImplementationOnce(async () => {
    throw new InternalErrorException(errorMetadata);
  });
  await assert.rejects(submitLogout(), redirectTo("/login"));
  assert.equal(cookieJar.size, 0);
  await signIn();
  cookieJar.delete(cookieName("refresh"));
  await assert.rejects(submitLogout(), redirectTo("/login"));
  assert.equal(cookieJar.size, 0);
  assert.equal(revoke.mock.callCount(), 1);
});

async function renderDashboardLayout(
  children: React.ReactNode,
  pathname: string | null = null,
) {
  const stream = await renderToReadableStream(
    createElement(
      PathnameContext.Provider,
      { value: pathname },
      withAppRouter(createElement(DashboardLayout, null, children)),
    ),
  );
  await stream.allReady;
  return (await new Response(stream).text()).replaceAll("<!-- -->", "");
}

const dashboardOverview = {
  PATIENT: "Personal health overview",
  DOCTOR: "Patient care overview",
  NUTRITIONIST: "Nutrition care overview",
  ADMIN: "Care assignment overview",
} satisfies Record<ApplicationRole, string>;

test("patient dashboard uses owned records, rolling boundaries and the saved prescription calendar", async (t) => {
  const now = new Date("2026-12-17T18:00:00Z");
  t.mock.timers.enable({ apis: ["Date"], now });
  const localDate = "2026-12-18";
  const secondUser = {
    ...applicationUser,
    id: otherProviderId,
    cognitoSub: otherProfileId,
    timezone: "Asia/Kuala_Lumpur",
  };
  const firstUser = { ...applicationUser, timezone: secondUser.timezone };
  findUserByCognitoSub.mock.mockImplementation(async (subject) =>
    [firstUser, secondUser].find(({ cognitoSub }) => cognitoSub === subject),
  );
  lockUserByCognitoSub.mock.mockImplementation(async (subject) =>
    [firstUser, secondUser].find(({ cognitoSub }) => cognitoSub === subject),
  );
  let user = firstUser;
  let glucose = "106.25";
  const actions = [
    { owner: firstUser.id, at: "2026-12-10T18:00:00.000Z", minutes: 100 },
    { owner: firstUser.id, at: "2026-12-10T18:00:00.001Z", minutes: 20 },
    { owner: firstUser.id, at: now.toISOString(), minutes: 15 },
    { owner: firstUser.id, at: "2026-12-17T18:00:00.001Z", minutes: 200 },
    { owner: secondUser.id, at: now.toISOString(), minutes: 60 },
  ];
  queryUsers.mock.mockImplementation(async ({ text }, params) => {
    assert.ok(params.includes(user.id));
    if (text.includes('"onboarding_completed_at"')) return { rows: [[true]] };
    if (text.startsWith('select "id" from "patient_profiles"')) {
      return {
        rows: [[user === firstUser ? patientProfileId : otherProfileId]],
      };
    }
    if (text.includes('from "glucose_readings"')) {
      assert.match(text, /"user_id" = \$\d+/);
      assert.ok(
        params.includes(user === firstUser ? patientProfileId : otherProfileId),
      );
      return {
        rows:
          user === firstUser
            ? [[patientProfileId, glucose, "FASTING", now.toISOString(), null]]
            : [],
      };
    }
    if (
      text.includes('from "exercise_logs"') ||
      text.includes('from "medication_logs"')
    ) {
      const field = text.includes('from "exercise_logs"')
        ? "performed_at"
        : "scheduled_at";
      assert.match(text, new RegExp(`"${field}" > \\$2.*"${field}" <= \\$3`));
      assert.deepEqual(params, [
        user.id,
        "2026-12-10T18:00:00.000Z",
        now.toISOString(),
      ]);
      if (field === "scheduled_at")
        return {
          rows:
            user === firstUser
              ? [
                  ["TAKEN", "2"],
                  ["SKIPPED", "1"],
                ]
              : [],
        };
      const total = actions
        .filter(
          ({ owner, at }) =>
            owner === user.id &&
            at > String(params[1]) &&
            at <= String(params[2]),
        )
        .reduce((sum, { minutes }) => sum + minutes, 0);
      return { rows: [[String(total)]] };
    }
    assert.match(text, /from "prescriptions"/);
    assert.deepEqual(params, [user.id, localDate, localDate, 0]);
    return { rows: [[user === firstUser ? "1" : "0"]] };
  });
  await signIn();
  const source = await readRecentGlucose(user.id);
  const data = await readPatientDashboard();
  assert.equal(data.glucose?.[0]?.glucoseMgDl, Number(source[0].glucoseMgDl));
  assert.equal(data.exercise, 35);
  assert.equal(data.currentPrescriptions, 1);
  assert.deepEqual(data.doseOutcomes, { TAKEN: 2, MISSED: 0, SKIPPED: 1 });
  assert.match(
    renderWithAppRouter(await PatientDashboardPage()),
    /106\.25 mg\/dL/,
  );
  glucose = "119.50";
  assert.match(
    renderWithAppRouter(await PatientDashboardPage()),
    /119\.5 mg\/dL/,
  );

  user = secondUser;
  cookieJar.clear();
  getUser.mock.mockImplementation(async () => ({
    Username: "synthetic-user",
    UserAttributes: [{ Name: "sub", Value: secondUser.cognitoSub }],
  }));
  await signIn(
    authResult({
      AccessToken: access({ sub: user.cognitoSub }),
      IdToken: id({ sub: user.cognitoSub }),
      RefreshToken: refreshToken,
    }),
  );
  const second = await readPatientDashboard();
  assert.deepEqual(second, {
    glucose: [],
    exercise: 60,
    currentPrescriptions: 0,
    doseOutcomes: null,
  });
  const markup = renderWithAppRouter(await PatientDashboardPage());
  assert.match(markup, /No readings yet\./);
  assert.match(markup, /No dose outcomes recorded\./);
  assert.doesNotMatch(markup, /119\.5 mg\/dL/);

  queryUsers.mock.mockImplementation(async ({ text }) => {
    if (text.includes('"onboarding_completed_at"')) return { rows: [[true]] };
    throw new Error("Synthetic query failure");
  });
  const failed = renderWithAppRouter(await PatientDashboardPage());
  assert.match(failed, /Could not load readings\./);
  assert.match(failed, /Could not load exercise\./);
  assert.match(failed, /Could not load dose outcomes\./);
  assert.doesNotMatch(
    failed,
    /No readings yet|>0 mg\/dL<|Synthetic query failure/,
  );
});

test("admin dashboard counts directory records by recorded status and reloads updates", async () => {
  useCognitoRole("ADMIN");
  enableChallengeAccount();
  await signIn(authResult(), "/admin/dashboard");
  const assignments = [
    { id: patientProfileId, status: "ACTIVE" },
    { id: otherProfileId, status: "PENDING" },
    { id: otherProviderId, status: "ACTIVE" },
  ];
  const date = "2026-12-17T18:00:00.000000Z";
  queryUsers.mock.mockImplementation(async ({ text }) => {
    assert.match(text, /from "care_assignments"/);
    assert.doesNotMatch(
      text,
      /prescriptions|glucose_readings|meal_logs|exercise_logs/,
    );
    if (text.includes("group by")) {
      const totals = new Map<string, number>();
      for (const { status } of assignments)
        totals.set(status, (totals.get(status) ?? 0) + 1);
      return {
        rows: [...totals].map(([status, count]) => [status, String(count)]),
      };
    }
    return {
      rows: assignments.map(({ id, status }) => [
        id,
        "Fixture patient",
        "Fixture provider",
        "MEDICAL",
        status,
        date,
        null,
      ]),
    };
  });
  const directory = await listAssignments({
    patient: "",
    provider: "",
    status: "ALL",
    scope: "ALL",
  });
  assert.equal(directory.status, "ready");
  const active = directory.rows.filter(
    ({ status }) => status === "ACTIVE",
  ).length;
  const initial = renderWithAppRouter(await AdminDashboardPage());
  assert.match(
    initial,
    new RegExp(`Active assignments</h3></div><p[^>]*>${active}</p>`),
  );
  assert.match(initial, /Revoked assignments<\/h3><\/div><p[^>]*>0<\/p>/);
  assignments[0].status = "REVOKED";
  const updated = renderWithAppRouter(await AdminDashboardPage());
  assert.match(updated, /Active assignments<\/h3><\/div><p[^>]*>1<\/p>/);
  assert.match(updated, /Revoked assignments<\/h3><\/div><p[^>]*>1<\/p>/);
  const calls = queryUsers.mock.callCount();
  useCognitoRole("PATIENT");
  await signIn();
  assert.match(
    renderWithAppRouter(await AdminDashboardPage()),
    /Access denied/,
  );
  assert.equal(queryUsers.mock.callCount(), calls);
});

function profileForm(fullName = "  Synthetic Updated Name  ") {
  const data = new FormData();
  data.set("fullName", fullName);
  return data;
}

function mockNameProjection(state: { name: string }, write?: () => void) {
  findUserByCognitoSub.mock.mockImplementation(async () => ({
    ...applicationUser,
    fullName: state.name,
  }));
  queryUsers.mock.mockImplementation(async ({ text }, values) => {
    if (/^(begin|commit|rollback|SET LOCAL )/.test(text)) return { rows: [] };
    if (text.startsWith('select "full_name"')) {
      assert.match(
        text,
        /where \("users"\."id" = \$1 and "users"\."cognito_sub" = \$2\) for update$/,
      );
      assert.deepEqual(values, [applicationUser.id, sub]);
      return { rows: [[state.name]] };
    }
    assert.match(text, /set "full_name" = \$1.*"users"\."full_name" = \$4/);
    assert.deepEqual(values?.slice(1), [applicationUser.id, sub, state.name]);
    write?.();
    state.name = String(values?.[0]);
    return { rows: [[applicationUser.id]] };
  });
}

function mockCognitoName(t: TestContext) {
  process.env.COGNITO_PROFILE_ENABLED = "true";
  const current = { name: applicationUser.fullName, subject: sub };
  getUser.mock.mockImplementation(async () => ({
    Username: "synthetic-user",
    UserAttributes: [
      { Name: "sub", Value: current.subject },
      { Name: "name", Value: current.name },
    ],
  }));
  updateUserAttributes.mock.mockImplementation(async ({ input }) => {
    current.name =
      input.UserAttributes?.find(({ Name }) => Name === "name")?.Value ??
      current.name;
    return {};
  });
  t.after(() => {
    delete process.env.COGNITO_PROFILE_ENABLED;
    updateUserAttributes.mock.restore();
  });
  return current;
}

test("Cognito profile edits use the verified access token and override stale ID-token attributes", async (t) => {
  process.env.COGNITO_PROFILE_ENABLED = "true";
  t.after(() => {
    delete process.env.COGNITO_PROFILE_ENABLED;
    updateUserAttributes.mock.restore();
  });
  const current = new Map([
    ["sub", sub],
    ["name", applicationUser.fullName],
    ["birthdate", "2000-02-29"],
    ["zoneinfo", "Asia/Kathmandu"],
  ]);
  getUser.mock.mockImplementation(async () => ({
    Username: "synthetic-user",
    UserAttributes: Array.from(current, ([Name, Value]) => ({ Name, Value })),
  }));
  await signIn(
    authResult({
      AccessToken: access(),
      IdToken: id({ name: "Older Signed Name", birthdate: "2001-01-01" }),
      RefreshToken: refreshToken,
    }),
  );
  const projected = { name: applicationUser.fullName };
  mockNameProjection(projected);
  updateUserAttributes.mock.mockImplementationOnce(async ({ input }) => {
    assert.equal(input.AccessToken, getCookie("access").value);
    assert.deepEqual(input.UserAttributes, [
      { Name: "name", Value: "New Cognito Name" },
    ]);
    current.set("name", "New Cognito Name");
    return {};
  });
  assert.equal(
    (await submitProfile(otherProfileId, idle, profileForm("Wrong Account")))
      .status,
    "error",
  );
  const result = await submitProfile(
    sub,
    idle,
    profileForm("New Cognito Name"),
  );
  assert.equal(result.status, "saved");
  assert.equal(projected.name, "New Cognito Name");
  assert.deepEqual(
    revalidatePath.mock.calls.map(({ arguments: args }) => args),
    [["/patient/dashboard"], ["/admin/users"], ["/admin/users/[id]", "page"]],
  );
  const initial = renderWithAppRouter(await AccountDetails());
  assert.match(initial, /New Cognito Name/);
  assert.match(initial, /2000-02-29/);
  assert.match(initial, /Asia\/Kathmandu/);
  assert.doesNotMatch(initial, /Older Signed Name|2001-01-01/);
  await signIn(
    authResult({
      AccessToken: access(),
      IdToken: id({ name: "Older Signed Name", birthdate: "2001-01-01" }),
      RefreshToken: refreshToken,
    }),
  );
  assert.match(renderWithAppRouter(await AccountDetails()), /2000-02-29/);

  updateUserAttributes.mock.mockImplementationOnce(async ({ input }) => {
    assert.deepEqual(input.UserAttributes, [
      { Name: "birthdate", Value: "" },
      { Name: "zoneinfo", Value: "" },
    ]);
    current.delete("birthdate");
    current.delete("zoneinfo");
    return {};
  });
  const clear = profileForm("New Cognito Name");
  clear.set("dateOfBirth", "");
  clear.set("timezone", "");
  assert.equal((await submitProfile(sub, idle, clear)).status, "saved");
  assert.doesNotMatch(
    renderWithAppRouter(await AccountDetails()),
    /2000-02-29|2001-01-01|Asia\/Kathmandu/,
  );
});

test("a PostgreSQL projection failure logs only a safe code and a later session retries", async (t) => {
  mockCognitoName(t);
  await signIn();
  const projected = { name: applicationUser.fullName };
  let fail = true;
  mockNameProjection(projected, () => {
    if (fail)
      throw Object.assign(new Error("Synthetic private SQL and parameters"), {
        code: "42501",
      });
  });
  const warn = t.mock.method(console, "warn", () => {});
  assert.equal(
    (await submitProfile(sub, idle, profileForm("Retried Name"))).status,
    "saved",
  );
  assert.equal(projected.name, applicationUser.fullName);
  assert.deepEqual(
    warn.mock.calls.map(({ arguments: args }) => args),
    [
      [
        "Cognito name projection (account-save) PostgreSQL operation failed",
        { code: "42501" },
      ],
    ],
  );
  assert.ok(
    queryUsers.mock.calls.some(
      ({ arguments: [{ text }] }) => text === "rollback",
    ),
  );
  fail = false;
  const session = await getSession();
  assert.equal(session.status, "authenticated");
  assert.equal(projected.name, "Retried Name");
});

test("failed Cognito name updates never write PostgreSQL even with preexisting name drift", async (t) => {
  const current = mockCognitoName(t);
  await signIn();
  current.name = "Earlier Cognito Name";
  updateUserAttributes.mock.mockImplementation(async () => {
    throw new Error("Synthetic failure");
  });
  t.mock.method(console, "warn", () => {});
  assert.equal((await submitProfile(sub, idle, profileForm())).status, "error");
  assert.equal(queryUsers.mock.callCount(), 0);
  assert.equal(revalidatePath.mock.callCount(), 0);
});

test("the post-save Cognito read rejects a different subject before projecting", async (t) => {
  const current = mockCognitoName(t);
  await signIn();
  const projected = { name: applicationUser.fullName };
  mockNameProjection(projected);
  updateUserAttributes.mock.mockImplementation(async () => {
    current.name = "Other Account Name";
    current.subject = otherProfileId;
    return {};
  });
  const warn = t.mock.method(console, "warn", () => {});
  assert.equal((await submitProfile(sub, idle, profileForm())).status, "saved");
  assert.equal(projected.name, applicationUser.fullName);
  assert.deepEqual(
    warn.mock.calls.map(({ arguments: args }) => args),
    [
      [
        "Cognito name projection (account-save)",
        { stage: "cognito-read", status: "denied" },
      ],
    ],
  );
});

test("an earlier Account save finishing after a newer save cannot overwrite its projection", async (t) => {
  const current = mockCognitoName(t);
  await signIn();
  const projected = { name: applicationUser.fullName };
  mockNameProjection(projected);
  const firstUpdated = Promise.withResolvers<void>();
  const finishFirst = Promise.withResolvers<void>();
  updateUserAttributes.mock.mockImplementationOnce(async () => {
    current.name = "First Name";
    firstUpdated.resolve();
    await finishFirst.promise;
    return {};
  });
  t.mock.method(console, "warn", () => {});
  const first = submitProfile(sub, idle, profileForm("First Name"));
  try {
    await firstUpdated.promise;
    assert.equal(
      (await submitProfile(sub, idle, profileForm("Second Name"))).status,
      "saved",
    );
  } finally {
    finishFirst.resolve();
  }
  assert.equal((await first).status, "saved");
  assert.equal(projected.name, "Second Name");
  assert.equal(
    queryUsers.mock.calls.filter(({ arguments: [{ text }] }) =>
      text.startsWith("update "),
    ).length,
    1,
  );
});

test("session recovery rereads Cognito after an outdated session snapshot", async (t) => {
  const current = mockCognitoName(t);
  await signIn();
  current.name = "Current Name";
  const projected = { name: current.name };
  mockNameProjection(projected);
  getUser.mock.mockImplementationOnce(async () => ({
    Username: "synthetic-user",
    UserAttributes: [
      { Name: "sub", Value: sub },
      { Name: "name", Value: "Outdated Name" },
    ],
  }));
  assert.equal((await getSession()).status, "authenticated");
  assert.equal(projected.name, "Current Name");
  assert.ok(
    queryUsers.mock.calls.some(({ arguments: [{ text }] }) =>
      text.endsWith("for update"),
    ),
  );
  assert.ok(
    queryUsers.mock.calls.every(
      ({ arguments: [{ text }] }) => !text.startsWith("update "),
    ),
  );
});

test("Cognito phone changes keep the old number pending SMS confirmation and protect SMS MFA", async (t) => {
  const { submitPhoneProfile } = await import(
    "@/features/users/server/phone-profile-actions"
  );
  process.env.COGNITO_PROFILE_ENABLED = "true";
  process.env.COGNITO_PROFILE_PHONE_ENABLED = "true";
  t.after(() => {
    delete process.env.COGNITO_PROFILE_ENABLED;
    delete process.env.COGNITO_PROFILE_PHONE_ENABLED;
    updateUserAttributes.mock.restore();
    verifyProfessionalCode.mock.restore();
  });
  let current = "+12025550101";
  let smsMfa = false;
  getUser.mock.mockImplementation(async () => ({
    Username: "synthetic-user",
    UserMFASettingList: smsMfa ? ["SMS_MFA"] : [],
    UserAttributes: [
      { Name: "sub", Value: sub },
      { Name: "name", Value: applicationUser.fullName },
      ...(current
        ? [
            { Name: "phone_number", Value: current },
            { Name: "phone_number_verified", Value: "true" },
          ]
        : []),
    ],
  }));
  await signIn();
  const phoneForm = (intent: string, field?: [string, string]) => {
    const values = new FormData();
    values.set("intent", intent);
    if (field) values.set(...field);
    return values;
  };
  updateUserAttributes.mock.mockImplementationOnce(async ({ input }) => {
    assert.equal(input.AccessToken, getCookie("access").value);
    assert.deepEqual(input.UserAttributes, [
      { Name: "phone_number", Value: "+9779800000000" },
    ]);
    return {
      CodeDeliveryDetailsList: [
        { AttributeName: "phone_number", DeliveryMedium: "SMS" },
      ],
    };
  });
  const change = phoneForm("save", ["phone", "+977 980-000-0000"]);
  assert.equal(
    (await submitPhoneProfile(otherProfileId, idle, change)).status,
    "error",
  );
  const result = await submitPhoneProfile(sub, idle, change);
  assert.equal(result.status, "pending");
  const pending = renderWithAppRouter(await AccountDetails());
  assert.match(pending, /awaiting verification/);
  assert.match(pending, /\+12025550101/);
  assert.doesNotMatch(pending, /\+9779800000000/);
  smsMfa = true;
  assert.equal(
    (await submitPhoneProfile(sub, idle, phoneForm("remove"))).status,
    "error",
  );
  smsMfa = false;
  verifyProfessionalCode.mock.mockImplementationOnce(async ({ input }) => {
    assert.equal(input.AttributeName, "phone_number");
    assert.equal(input.AccessToken, getCookie("access").value);
    current = "+9779800000000";
  });
  assert.equal(
    (
      await submitPhoneProfile(
        sub,
        idle,
        phoneForm("verify", ["code", "123456"]),
      )
    ).status,
    "saved",
  );
  assert.match(renderWithAppRouter(await AccountDetails()), /\+9779800000000/);
  updateUserAttributes.mock.mockImplementationOnce(async ({ input }) => {
    assert.deepEqual(input.UserAttributes, [
      { Name: "phone_number", Value: "" },
    ]);
    current = "";
    return {};
  });
  assert.equal(
    (await submitPhoneProfile(sub, idle, phoneForm("remove"))).status,
    "saved",
  );
  assert.doesNotMatch(
    renderWithAppRouter(await AccountDetails()),
    /awaiting verification|9800000000|Remove phone number/,
  );
});

test("profile pictures use private write-once keys and preserve the saved reference on failure or stale submission", async (t) => {
  const { submitProfilePhoto } = await import(
    "@/features/users/server/profile-photo-actions"
  );
  const sharp = (await import("sharp")).default;
  process.env.AWS_STORAGE_BUCKET = "dms-synthetic-profile-pictures";
  t.after(() => {
    delete process.env.AWS_STORAGE_BUCKET;
  });
  await signIn();
  const input = await sharp({
    create: { width: 8, height: 8, channels: 3, background: "white" },
  })
    .png()
    .toBuffer();
  function photoForm(intent: "save" | "remove") {
    const form = new FormData();
    form.set("intent", intent);
    if (intent === "save")
      form.set("photo", new File([new Uint8Array(input)], "picture.png"));
    return form;
  }
  let currentKey: string | null = null;
  let putSucceeds = true;
  const uploaded: string[] = [];
  const fetch = t.mock.method(
    globalThis,
    "fetch",
    async (input: URL, options: RequestInit) => {
      assert.equal(
        input.hostname,
        "dms-synthetic-profile-pictures.s3.us-east-1.amazonaws.com",
      );
      assert.equal(options.method, "PUT");
      assert.equal(new Headers(options.headers).get("if-none-match"), "*");
      assert.equal(
        new Headers(options.headers).get("content-type"),
        "image/webp",
      );
      assert.equal(
        new Headers(options.headers).get("cache-control"),
        "private, no-store",
      );
      const image = await new Response(options.body).arrayBuffer();
      assert.equal((await sharp(Buffer.from(image)).metadata()).format, "webp");
      if (putSucceeds) uploaded.push(input.pathname.slice(1));
      return new Response(null, { status: putSucceeds ? 200 : 503 });
    },
  );
  queryUsers.mock.mockImplementation(async ({ text }, params = []) => {
    assert.match(
      text,
      /where \("users"\."id" = \$2 and "users"\."cognito_sub" = \$3 and "users"\."photo_object_key"/,
    );
    const [next, id, subject, previous = null] = params;
    assert.equal(id, applicationUser.id);
    assert.equal(subject, sub);
    if (next) assert.ok(uploaded.includes(String(next)));
    if (previous !== currentKey) return { rows: [] };
    currentKey = next === null ? null : String(next);
    return { rows: [[id]] };
  });
  findUserByCognitoSub.mock.mockImplementation(async () => ({
    ...applicationUser,
    photoObjectKey: currentKey,
  }));
  const submit = (
    expected: string | null,
    intent: "save" | "remove",
    subject = sub,
  ) => submitProfilePhoto(subject, expected, idle, photoForm(intent));

  assert.match(
    renderWithAppRouter(await AccountDetails()),
    /src="\/default-avatar\.png"/,
  );
  assert.equal(fetch.mock.callCount(), 0);
  assert.equal((await submit(null, "save", otherProfileId)).status, "error");
  assert.equal(fetch.mock.callCount(), 0);
  assert.equal(queryUsers.mock.callCount(), 0);

  assert.equal((await submit(null, "save")).status, "saved");
  const first = uploaded.at(-1);
  assert.ok(first);
  assert.ok(first.startsWith(`profile-photos/${applicationUser.id}/`));
  assert.equal(currentKey, first);
  const photoMarkup = renderWithAppRouter(await AccountDetails());
  assert.match(photoMarkup, /X-Amz-Expires=60/);
  assert.match(photoMarkup, /Remove picture/);

  putSucceeds = false;
  const writes = queryUsers.mock.callCount();
  assert.equal((await submit(first, "save")).status, "error");
  assert.equal(queryUsers.mock.callCount(), writes);
  assert.equal(currentKey, first);
  putSucceeds = true;
  assert.equal((await submit(first, "save")).status, "saved");
  const replacement = uploaded.at(-1);
  assert.ok(replacement);
  assert.notEqual(replacement, first);
  assert.equal((await submit(first, "remove")).status, "error");
  assert.equal(currentKey, replacement);

  process.env.AWS_STORAGE_BUCKET = "invalid.bucket";
  const fallback = renderWithAppRouter(await AccountDetails());
  assert.match(fallback, /src="\/default-avatar\.png"/);
  assert.match(fallback, /Remove picture/);
  assert.equal(currentKey, replacement);

  const requests = fetch.mock.callCount();
  assert.equal((await submit(replacement, "remove")).status, "saved");
  assert.equal(currentKey, null);
  assert.equal(fetch.mock.callCount(), requests);
  assert.match(
    renderWithAppRouter(await AccountDetails()),
    /src="\/default-avatar\.png"/,
  );
});

test("a new application account starts with the local default picture", async () => {
  lockUserByCognitoSub.mock.mockImplementationOnce(async () => undefined);
  await signIn();
  const [initial] = createProfile.mock.calls;
  assert.ok(initial);
  assert.equal(Object.hasOwn(initial.arguments[0], "photoObjectKey"), false);
  assert.match(
    renderWithAppRouter(await AccountDetails()),
    /src="\/default-avatar\.png"/,
  );
});

test("Cognito picture keeps the stable owner reference, preserves it on failed upload and clears it on removal", async (t) => {
  const { submitProfilePhoto } = await import(
    "@/features/users/server/profile-photo-actions"
  );
  const sharp = (await import("sharp")).default;
  const bucket = "synthetic-profile-bucket";
  const photoKey =
    "profile-photos/" +
    applicationUser.id +
    "/c83aff2b-76a2-42ac-8254-ffd8382bd218.webp";
  let picture = `s3://${bucket}/${photoKey}`;
  process.env.COGNITO_PROFILE_ENABLED = "true";
  process.env.AWS_STORAGE_BUCKET = bucket;
  t.after(() => {
    delete process.env.COGNITO_PROFILE_ENABLED;
    delete process.env.AWS_STORAGE_BUCKET;
    updateUserAttributes.mock.restore();
  });
  getUser.mock.mockImplementation(async () => ({
    Username: "synthetic-user",
    UserAttributes: [
      { Name: "sub", Value: sub },
      { Name: "name", Value: applicationUser.fullName },
      ...(picture ? [{ Name: "picture", Value: picture }] : []),
    ],
  }));
  await signIn();
  queryUsers.mock.mockImplementation(async ({ text }) => ({
    rows: text.endsWith("for update") ? [[applicationUser.id]] : [],
  }));
  const input = await sharp({
    create: { width: 8, height: 8, channels: 3, background: "white" },
  })
    .png()
    .toBuffer();
  const form = new FormData();
  form.set("intent", "save");
  form.set("photo", new File([new Uint8Array(input)], "synthetic.png"));
  let uploadOk = false;
  let uploaded: string | undefined;
  const diagnostic = t.mock.method(console, "warn", () => {});
  t.mock.method(globalThis, "fetch", async (url: URL) => {
    assert.equal(url.hostname, `${bucket}.s3.us-east-1.amazonaws.com`);
    if (uploadOk) uploaded = url.pathname.slice(1);
    return uploadOk
      ? new Response(null, { status: 200 })
      : new Response(
          "<Error><Code>AccessDenied</Code><Message>synthetic-private-details</Message></Error>",
          { status: 403 },
        );
  });
  const original = picture;
  assert.match(renderWithAppRouter(await AccountDetails()), /X-Amz-Expires=60/);
  const storageFailure = await submitProfilePhoto(
    sub,
    photoKey,
    idle,
    form,
    original,
  );
  assert.equal(storageFailure.status, "error");
  assert.equal(
    storageFailure.message,
    "Could not update your profile picture. Try again.",
  );
  assert.deepEqual(diagnostic.mock.calls.at(-1)?.arguments, [
    "Profile picture update failed",
    { stage: "s3-upload", code: "AccessDenied", status: 403 },
  ]);
  assert.equal(picture, original);
  uploadOk = true;
  updateUserAttributes.mock.mockImplementationOnce(async () => {
    throw new NotAuthorizedException({
      $metadata: {},
      message: "synthetic-private-details",
    });
  });
  const cognitoFailure = await submitProfilePhoto(
    sub,
    photoKey,
    idle,
    form,
    original,
  );
  assert.equal(cognitoFailure.status, "error");
  assert.equal(cognitoFailure.message, storageFailure.message);
  assert.deepEqual(diagnostic.mock.calls.at(-1)?.arguments, [
    "Profile picture update failed",
    { stage: "cognito-write", code: "NotAuthorizedException" },
  ]);
  assert.equal(picture, original);
  updateUserAttributes.mock.mockImplementationOnce(async ({ input }) => {
    assert.ok(uploaded);
    assert.deepEqual(input.UserAttributes, [
      { Name: "picture", Value: `s3://${bucket}/${uploaded}` },
    ]);
    picture = String(input.UserAttributes?.[0]?.Value);
    return {};
  });
  assert.equal(
    (await submitProfilePhoto(sub, photoKey, idle, form, original)).status,
    "saved",
  );
  assert.notEqual(picture, original);
  assert.ok(uploaded);
  const clear = new FormData();
  clear.set("intent", "remove");
  assert.equal(
    (await submitProfilePhoto(sub, photoKey, idle, clear, original)).status,
    "error",
  );
  updateUserAttributes.mock.mockImplementationOnce(async ({ input }) => {
    assert.deepEqual(input.UserAttributes, [{ Name: "picture", Value: "" }]);
    picture = "";
    return {};
  });
  assert.equal(
    (await submitProfilePhoto(sub, uploaded, idle, clear, picture)).status,
    "saved",
  );
  assert.match(
    renderWithAppRouter(await AccountDetails()),
    /src="\/default-avatar\.png"/,
  );
});

for (const [role, path, workspace] of dashboardRoutes) {
  test(`${role} can update only their own display name while keeping their account time zone`, async () => {
    assert.notEqual(process.env.COGNITO_PROFILE_ENABLED, "true");
    useCognitoRole(role);
    await signIn(authResult(), path);
    const cognitoWrites = updateUserAttributes.mock.callCount();
    queryUsers.mock.mockImplementationOnce(async () => ({
      rows: [[applicationUser.id]],
    }));
    const profile = {
      fullName: "Synthetic Updated Name",
    };

    assert.deepEqual(await submitProfile(sub, idle, profileForm()), {
      status: "saved",
      profile,
    });
    const [
      {
        arguments: [query, params],
      },
    ] = queryUsers.mock.calls;
    assert.equal(queryUsers.mock.callCount(), 1);
    assert.equal(
      query.text,
      'update "users" set "full_name" = $1 where ("users"."id" = $2 and "users"."cognito_sub" = $3) returning "id"',
    );
    assert.deepEqual(params, [profile.fullName, applicationUser.id, sub]);
    assert.equal(updateUserAttributes.mock.callCount(), cognitoWrites);
    assert.equal(refresh.mock.callCount(), 1);

    findUserByCognitoSub.mock.mockImplementation(async () => ({
      ...applicationUser,
      ...profile,
    }));
    const markup = await renderDashboardLayout(
      createElement(AccountPage),
      "/account",
    );
    assert.match(markup, /Account menu for Synthetic Updated Name/);
    assert.match(markup, /<dd[^>]*>UTC<\/dd>/);
    assert.match(markup, /Edit profile/);
    assert.doesNotMatch(markup, /name="(?:fullName|timezone)"/);
  });

  test(`login uses the Cognito role path and Account offers profile editing for ${role}`, async () => {
    useCognitoRole(role);
    await signIn(authResult(), path);
    assert.equal(setCookie.mock.callCount(), 4);
    const account = renderWithAppRouter(await AccountDetails());
    assert.match(account, /<button[^>]*>Upload picture<\/button>/);
    assert.match(account, /src="\/default-avatar\.png"/);
    assert.doesNotMatch(account, /Remove picture/);
    assert.match(account, /<button[^>]*>Edit profile<\/button>/);

    assert.doesNotMatch(
      account,
      /Sign out|View health profile|Go to your dashboard/,
    );
  });

  for (const [routeRole, route, label, page] of dashboardRoutes) {
    test(`direct request to ${route} as ${role}`, async () => {
      useCognitoRole(role);
      await signIn(authResult(), path);
      const markup = await renderDashboardLayout(await page(), route);
      assert.equal(markup.match(/<main\b/g)?.length, 1);
      assert.match(markup, /href="#main-content"/);
      const sidebar = markup.match(/<aside\b[\s\S]*?<\/aside>/)?.[0];
      assert.ok(sidebar);
      assert.ok(
        sidebar.includes(`aria-label="${workspace} workspace navigation"`),
      );
      assert.deepEqual(
        [...sidebar.matchAll(/<a\b[^>]*href="([^"]+)"/g)].map(
          (link) => link[1],
        ),
        [
          path,
          ...(role === "PATIENT"
            ? [
                "/patient/glucose",
                "/patient/meals",
                "/patient/exercise",
                "/patient/reports",
                "/patient/care-team",
                "/patient/prescriptions",
                "/patient/diet-plans",
                "/patient/medical-feedback",
              ]
            : []),
          ...(role === "DOCTOR" || role === "NUTRITIONIST"
            ? [`/${role.toLowerCase()}/patients`]
            : []),
          ...(role === "DOCTOR"
            ? ["/doctor/prescriptions", "/doctor/medical-notes"]
            : []),
          ...(role === "NUTRITIONIST" ? ["/nutritionist/diet-plans"] : []),
          ...(role === "ADMIN"
            ? ["/admin/users", "/admin/assignments", "/admin/education"]
            : []),
          // Notifications and Account are reached from the header.
          "/education",
          ...(role === "PATIENT" ? ["/patient/profile"] : []),
        ],
      );
      assert.ok(!sidebar.includes(applicationUser.fullName));
      assert.ok(!sidebar.includes(email));
      const header = markup.match(/<header\b[\s\S]*?<\/header>/)?.[0];
      assert.ok(header);
      assert.ok(
        header.includes(
          `aria-label="Account menu for ${applicationUser.fullName}"`,
        ),
      );
      assert.ok(header.includes(`>${workspace}</span>`));
      assert.match(
        header,
        /<button\b[^>]*type="button"[^>]*aria-haspopup="menu"[^>]*aria-expanded="false"/,
      );
      assert.match(header, /src="\/default-avatar\.png"/);
      if (role === "PATIENT") {
        assert.match(markup, /aria-label="Patient bottom navigation"/);
        assert.doesNotMatch(header, /Open workspace navigation/);
      } else {
        assert.match(header, /aria-label="Open workspace navigation"/);
        assert.doesNotMatch(markup, /Patient bottom navigation/);
      }
      const main = markup.slice(markup.indexOf("<main"));
      if (role === routeRole) {
        assert.match(header, /aria-current="page"[^>]*>Dashboard<\/span>/);
        assert.ok(main.includes(`${label} dashboard`));
        assert.equal(main.match(/<h1\b/g)?.length, 1);
        assert.ok(main.includes(dashboardOverview[role]));
        if (role === "PATIENT") {
          assert.match(
            main,
            /href="\/patient\/care-team"[^>]*>My Care Team<\/a>/,
          );
        }
        if (role === "PATIENT" || role === "DOCTOR") {
          assert.match(
            main,
            new RegExp(
              `href="/${role.toLowerCase()}/prescriptions"[^>]*>Prescriptions(?: and dose history)?</a>`,
            ),
          );
        }
        if (role === "ADMIN") {
          assert.match(main, /href="\/admin\/users"[^>]*>Manage users<\/a>/);
          assert.match(
            main,
            /href="\/admin\/assignments"[^>]*>Care Assignments<\/a>/,
          );
          assert.match(main, /Active assignments/);
        } else {
          if (role === "DOCTOR" || role === "NUTRITIONIST") {
            assert.match(
              main,
              new RegExp(
                `href="/${role.toLowerCase()}/patients"[^>]*>My Patients</a>`,
              ),
            );
          }
          assert.match(main, />Unavailable<\/p>/);
        }
        assert.doesNotMatch(main, /tabular-nums|<canvas\b/);
        assert.ok(main.includes(applicationUser.fullName));
        // Account and sign-out live in the header's account menu, not the page.
        assert.doesNotMatch(main, /data-destination="\/account"|Sign out/);
        assert.match(header, /<form\b[^>]*>[\s\S]*Account menu for/);
        // The bell opens a popover of recent notifications.
        assert.match(header, /<button\b[^>]*aria-label="Notifications/);
        assert.ok(!main.includes(email));
      } else {
        assert.doesNotMatch(header, /aria-label="Breadcrumb"/);
        assert.match(main, /Access denied/);
        assert.ok(!main.includes(dashboardOverview[routeRole]));
        assert.ok(main.includes(`data-destination="${path}"`));
        assert.ok(!main.includes(applicationUser.fullName));
        assert.ok(!main.includes(`${label} dashboard`));
        assert.doesNotMatch(main, /data-destination="\/account"/);
      }
      assert.ok(!markup.includes(applicationUser.id));
      assert.ok(!markup.includes(sub));
      for (const name of ["access", "id", "refresh", "session"] as const) {
        assert.ok(!markup.includes(getCookie(name).value));
      }
    });
  }
}

test("profile updates reject invalid fields, duplicates and protected fields", async () => {
  await signIn();
  const invalid = await submitProfile(sub, idle, profileForm(" \u200d "));
  assert.equal(invalid.status, "error");
  assert.ok(
    invalid.status === "error" && invalid.fieldErrors?.fullName?.length,
  );
  const oversizedName = await submitProfile(
    sub,
    idle,
    profileForm("𠮷".repeat(151)),
  );
  assert.ok(
    oversizedName.status === "error" &&
      oversizedName.fieldErrors?.fullName?.length,
  );
  const duplicate = profileForm();
  duplicate.append("fullName", "Another name");
  assert.equal((await submitProfile(sub, idle, duplicate)).status, "error");
  for (const field of [
    "id",
    "cognitoSub",
    "role",
    "email",
    "createdAt",
    "timezone",
  ]) {
    const data = profileForm();
    data.set(field, "synthetic");
    assert.equal((await submitProfile(sub, idle, data)).status, "error");
  }
  assert.equal(queryUsers.mock.callCount(), 0);
  assert.equal(refresh.mock.callCount(), 0);
});

test("profile updates require a checked origin and a current authorized session", async () => {
  assert.equal((await submitProfile(sub, idle, profileForm())).status, "error");
  await signIn();
  requestHeaders.delete("origin");
  assert.equal((await submitProfile(sub, idle, profileForm())).status, "error");
  requestHeaders.set("origin", "https://example.test");
  getUser.mock.mockImplementationOnce(async () => {
    throw new NotAuthorizedException({
      message: "synthetic revoked token",
      $metadata: {},
    });
  });
  assert.equal((await submitProfile(sub, idle, profileForm())).status, "error");
  assert.equal(queryUsers.mock.callCount(), 0);
  assert.equal(refresh.mock.callCount(), 0);
});

test("profile updates report missing rows and database failures without refreshing", async () => {
  await signIn();
  queryUsers.mock.mockImplementationOnce(async () => ({ rows: [] }));
  const missing = await submitProfile(sub, idle, profileForm());
  assert.equal(missing.status, "error");
  queryUsers.mock.mockImplementationOnce(async () => {
    throw new Error("synthetic private write failure");
  });
  assert.deepEqual(await submitProfile(sub, idle, profileForm()), missing);
  assert.doesNotMatch(JSON.stringify(missing), /private write failure/);
  assert.equal(refresh.mock.callCount(), 0);
});

test("Account reads the newly signed-in user's profile and rejects a previous user's draft", async () => {
  await signIn();
  const first = renderWithAppRouter(await AccountDetails());
  assert.match(first, /Established Patient Name/);
  assert.match(first, /<dd[^>]*>UTC<\/dd>/);
  assert.doesNotMatch(first, /name="(?:fullName|timezone)"/);
  await assert.rejects(submitLogout(), redirectTo("/login"));

  const otherUser = {
    id: otherProviderId,
    cognitoSub: otherProfileId,
    fullName: "Second Synthetic Account",
    timezone: "America/Toronto",
    photoObjectKey: null,
  };
  useCognitoRole("DOCTOR");
  getUser.mock.mockImplementation(async () => ({
    UserAttributes: [{ Name: "sub", Value: otherUser.cognitoSub }],
    Username: "synthetic-user",
  }));
  lockUserByCognitoSub.mock.mockImplementation(async (subject) =>
    subject === otherUser.cognitoSub ? otherUser : undefined,
  );
  findUserByCognitoSub.mock.mockImplementation(async (subject) =>
    subject === otherUser.cognitoSub ? otherUser : undefined,
  );
  await signIn(
    authResult({
      AccessToken: access({ sub: otherUser.cognitoSub }),
      IdToken: id({ sub: otherUser.cognitoSub, email: "doctor@example.test" }),
      RefreshToken: refreshToken,
    }),
    "/doctor/dashboard",
  );

  const second = renderWithAppRouter(await AccountDetails());
  assert.match(second, /Second Synthetic Account/);
  assert.match(second, /<dd[^>]*>America\/Toronto<\/dd>/);
  assert.match(second, /doctor@example\.test/);
  assert.doesNotMatch(
    second,
    /Established Patient Name|>UTC<|patient@example\.test/,
  );
  assert.equal((await submitProfile(sub, idle, profileForm())).status, "error");
  assert.equal(queryUsers.mock.callCount(), 0);
  assert.equal(refresh.mock.callCount(), 0);
});

test("each dashboard redirects anonymous requests to login and API guards return 401", async () => {
  for (const [, , , page] of dashboardRoutes)
    await assert.rejects(page(), redirectTo("/login"));
  await assert.rejects(
    requirePermission("account:view-own"),
    accessFailure("unauthenticated", 401),
  );
});

test("the account page renders its authorized details inside the shared shell", async () => {
  await signIn();
  const markup = await renderDashboardLayout(
    createElement(AccountPage),
    "/account",
  );

  assert.equal(markup.match(/<main\b/g)?.length, 1);
  assert.match(markup, /<main\b[^>]*id="main-content"/);
  assert.match(markup, /<h1\b[^>]*>Account<\/h1>/);
  assert.match(markup, /aria-current="page"[^>]*>Account<\/span>/);
  assert.match(markup, /Established Patient Name/);
  assert.match(markup, /<button[^>]*>Edit profile<\/button>/);
  assert.doesNotMatch(markup, /data-destination="\/patient\/dashboard"/);
  for (const name of ["access", "id", "refresh", "session"] as const) {
    assert.ok(!markup.includes(getCookie(name).value));
  }
});

test("the authenticated layout reads the desktop sidebar preference on reload", async () => {
  await signIn();
  setCookie(SIDEBAR_PREFERENCE_COOKIE, "collapsed", {
    expires: new Date(Date.now() + 86_400_000),
  });
  const markup = await renderDashboardLayout(await PatientDashboardPage());
  assert.match(markup, /<aside[^>]*data-state="collapsed"/);
  assert.match(markup, /aria-expanded="false" aria-label="Expand sidebar"/);
  assert.match(markup, /Account menu for Established Patient Name/);
});

test("an existing user with no photo renders the bundled default avatar", async () => {
  await signIn();
  findUserByCognitoSub.mock.mockImplementationOnce(async () => ({
    ...applicationUser,
    fullName: "e\u0301lodie  李",
  }));

  const markup = await renderDashboardLayout(null);
  assert.match(markup, /src="\/default-avatar\.png"/);
});

test("the header keeps the default avatar and accessible label when the account name is blank", async () => {
  await signIn();
  findUserByCognitoSub.mock.mockImplementationOnce(async () => ({
    ...applicationUser,
    fullName: " ",
  }));

  const markup = await renderDashboardLayout(null);
  assert.match(markup, /aria-label="Account menu for Signed-in user"/);
  assert.match(markup, /src="\/default-avatar\.png"/);
});

test("a renewable or signed-out session renders no role navigation", async () => {
  const signedOut = await renderDashboardLayout(null);
  assert.doesNotMatch(
    signedOut,
    /<aside\b|workspace navigation|Account menu for/,
  );

  await signIn();
  expireShortCookies();
  const renewable = await renderDashboardLayout(await PatientDashboardPage());
  assert.match(renewable, /Restoring your session/);
  assert.doesNotMatch(
    renewable,
    /<aside\b|workspace navigation|Account menu for/,
  );
});

for (const status of ["missing", "database-failure"] as const) {
  test(`dashboard and API access fail safely for ${status}`, async () => {
    await signIn();
    const previousCookies = [...cookieJar];
    if (status === "missing")
      findUserByCognitoSub.mock.mockImplementation(async () => undefined);
    if (status === "database-failure")
      findUserByCognitoSub.mock.mockImplementation(async () => {
        throw Object.assign(new Error("synthetic-private-db-detail"), {
          code: "ETIMEDOUT",
        });
      });

    const unavailable = status === "database-failure";
    const markup = await renderDashboardLayout(await PatientDashboardPage());
    assert.match(
      markup,
      unavailable ? /Reload this page to try again/ : /Access denied/,
    );
    assert.doesNotMatch(
      markup,
      /Established Patient Name|synthetic-private-db-detail|Go to your dashboard/,
    );
    assert.doesNotMatch(
      markup,
      /<aside\b|workspace navigation|Account menu for/,
    );
    await assert.rejects(
      requirePermission("account:view-own"),
      unavailable
        ? accessFailure("unavailable", 503)
        : accessFailure("forbidden", 403),
    );
    assert.equal(createProfile.mock.callCount(), 0);
    assert.deepEqual([...cookieJar], previousCookies);
  });
}

test("login rejects a redirect-like Cognito group before issuing session cookies", async () => {
  initiate.mock.mockImplementationOnce(async () =>
    authResult({
      AccessToken: access({ "cognito:groups": ["//outside.example.test"] }),
      IdToken: id(),
      RefreshToken: refreshToken,
    }),
  );
  const result = await submitLogin({ status: "idle" }, form());
  assert.equal(result.status, "error");
  assert.equal(setCookie.mock.callCount(), 0);
  assert.equal(revoke.mock.callCount(), 1);
});

test("login rejects a client-supplied redirect destination", async () => {
  const values = form();
  values.set("next", "//outside.example.test");
  assert.equal((await submitLogin({ status: "idle" }, values)).status, "error");
  assert.equal(initiate.mock.callCount(), 0);
  assert.equal(setCookie.mock.callCount(), 0);
});

for (const [role, path, label, page] of dashboardRoutes) {
  test(`${path} gates data until renewal and applies the current ${role} role`, async () => {
    useCognitoRole(role);
    await signIn(authResult(), path);
    const originalDeadline = getCookie("refresh").options.expires.getTime();
    cookieJar.delete(
      cookieName(role === "PATIENT" || role === "DOCTOR" ? "id" : "access"),
    );
    const initial = renderWithAppRouter(await page());
    assert.match(initial, /Restoring your session/);
    assert.doesNotMatch(
      initial,
      /Established Patient Name|data-destination="\/account"/,
    );
    await assert.rejects(
      requirePermission("account:view-own"),
      accessFailure("renewable", 401),
    );
    assert.equal(initiate.mock.callCount(), 1);

    initiate.mock.mockImplementationOnce(async () => authResult());
    assert.equal(await renewSessionAction(), "authenticated");
    assert.equal(
      getCookie("refresh").options.expires.getTime(),
      originalDeadline,
    );
    const restored = renderWithAppRouter(await page());
    assert.ok(restored.includes(`${label} dashboard`));
    assert.match(restored, /Established Patient Name/);
    assert.doesNotMatch(restored, /Restoring your session/);
    assert.equal(await renewSessionAction(), "authenticated");
    assert.equal(initiate.mock.callCount(), 2);
  });
}

test("a live role change denies stale access until a newly issued token is accepted", async () => {
  await signIn();
  useCognitoRole("NUTRITIONIST");
  assert.doesNotMatch(
    renderWithAppRouter(await PatientDashboardPage()),
    /Established Patient Name/,
  );
  assert.equal(findUserByCognitoSub.mock.callCount(), 0);
  assert.equal(initiate.mock.callCount(), 1);

  initiate.mock.mockImplementationOnce(async () => authResult());
  assert.equal(await renewSessionAction(), "authenticated");
  const markup = renderWithAppRouter(await PatientDashboardPage());
  assert.match(markup, /Access denied/);
  assert.match(markup, /data-destination="\/nutritionist\/dashboard"/);
  assert.doesNotMatch(
    markup,
    /Established Patient Name|Restoring your session/,
  );
  assert.match(
    renderWithAppRouter(await NutritionistDashboardPage()),
    /Established Patient Name/,
  );
});

test("fresh sign-in follows a changed role and the restored DOCTOR membership", async () => {
  useCognitoRole("DOCTOR");
  await signIn(authResult(), "/doctor/dashboard");

  useCognitoRole("NUTRITIONIST");
  assert.doesNotMatch(
    renderWithAppRouter(await DoctorDashboardPage()),
    /Established Patient Name/,
  );
  await signIn(authResult(), "/nutritionist/dashboard");
  assert.match(
    renderWithAppRouter(await NutritionistDashboardPage()),
    /Established Patient Name/,
  );

  useCognitoRole("DOCTOR");
  assert.doesNotMatch(
    renderWithAppRouter(await NutritionistDashboardPage()),
    /Established Patient Name/,
  );
  await signIn(authResult(), "/doctor/dashboard");
  assert.match(
    renderWithAppRouter(await DoctorDashboardPage()),
    /Established Patient Name/,
  );
  assert.equal(addToGroup.mock.callCount(), 0);
});

test("renewal denies a new access token with the recognized group removed", async () => {
  await signIn();
  expireShortCookies();
  const existingSession = [...cookieJar];
  initiate.mock.mockImplementationOnce(async () =>
    authResult({
      AccessToken: access({ "cognito:groups": ["custom-group"] }),
      IdToken: id(),
      RefreshToken: refreshToken,
    }),
  );
  assert.equal(await renewSessionAction(), "denied");
  assert.deepEqual([...cookieJar], existingSession);
  assert.equal(getUser.mock.callCount(), 1);
  assert.equal(findUserByCognitoSub.mock.callCount(), 0);
  assert.doesNotMatch(
    renderWithAppRouter(await PatientDashboardPage()),
    /Established Patient Name/,
  );
});

test("dashboard renewal denies a disabled account without exposing protected content", async () => {
  await signIn();
  expireShortCookies();
  disableAccount();
  initiate.mock.mockImplementationOnce(async () => authResult());
  await assert.rejects(renewSessionAction(), redirectTo("/login"));
  await assert.rejects(PatientDashboardPage(), redirectTo("/login"));
  assert.equal(cookieJar.size, 0);
});

test("dashboard renewal preserves a recoverable session during a database outage", async () => {
  await signIn();
  expireShortCookies();
  const previousCookies = [...cookieJar];
  findUserByCognitoSub.mock.mockImplementationOnce(async () => {
    throw new Error("synthetic-private-db-detail");
  });
  initiate.mock.mockImplementationOnce(async () => authResult());
  assert.equal(await renewSessionAction(), "unavailable");
  assert.deepEqual([...cookieJar], previousCookies);
  assert.doesNotMatch(
    renderWithAppRouter(await PatientDashboardPage()),
    /Established Patient Name/,
  );

  initiate.mock.mockImplementationOnce(async () => authResult());
  assert.equal(await renewSessionAction(), "authenticated");
  assert.match(
    renderWithAppRouter(await PatientDashboardPage()),
    /Established Patient Name/,
  );
});

test("invalid and absolutely expired sessions redirect dashboard requests without attempting renewal", async (t) => {
  t.mock.timers.enable({ apis: ["Date"] });
  await signIn();
  const metadata = getCookie("session");
  metadata.value += "x";
  await assert.rejects(PatientDashboardPage(), redirectTo("/login"));
  metadata.value = metadata.value.slice(0, -1);
  t.mock.timers.setTime(getCookie("refresh").options.expires.getTime());
  await assert.rejects(PatientDashboardPage(), redirectTo("/login"));
  assert.equal(initiate.mock.callCount(), 1);
});

test("patient ownership matches the profile UUID and the authenticated application user ID", async () => {
  await signIn();
  queryUsers.mock.mockImplementationOnce(async () => ({
    rows: [[patientProfileId]],
  }));
  await requirePatientOwnership(patientProfileId, "profile:manage-own");
  const call = queryUsers.mock.calls[0]?.arguments;
  assert.ok(call);
  const [{ text }, params] = call;
  assert.match(
    text,
    /^select "id" from "patient_profiles" where "patient_profiles"\."id" in \(select "id" from "patient_profiles"/,
  );
  assert.match(
    text,
    /"patient_profiles"\."id" = \$1 and "patient_profiles"\."user_id" = \$2/,
  );
  assert.deepEqual(params, [patientProfileId, applicationUser.id, 1]);
  assert.ok(!text.includes(patientProfileId));
  assert.ok(!params.includes(sub));
});

for (const [scenario, requestedProfile] of [
  ["another patient's profile", otherProfileId],
  ["no profile after sign-in", patientProfileId],
  ["an application user ID passed as the profile ID", applicationUser.id],
  ["a Cognito subject passed as the profile ID", sub],
] as const) {
  test(`patient ownership denies ${scenario} without revealing existence`, async () => {
    await signIn();
    queryUsers.mock.mockImplementationOnce(async () => ({ rows: [] }));
    await assert.rejects(
      requirePatientOwnership(requestedProfile, "glucose:manage-own"),
      accessFailure("forbidden", 403),
    );
    assert.deepEqual(queryUsers.mock.calls[0]?.arguments[1], [
      requestedProfile,
      applicationUser.id,
      1,
    ]);
    assert.equal(createProfile.mock.callCount(), 0);
  });
}

test("invalid record identifiers are denied before a database lookup", async () => {
  await signIn();
  await assert.rejects(
    requirePatientOwnership("invalid", "glucose:manage-own"),
    accessFailure("forbidden", 403),
  );
  await assert.rejects(
    requireActiveCareAssignment("invalid", "patients:view-assigned"),
    accessFailure("forbidden", 403),
  );
  assert.equal(findUserByCognitoSub.mock.callCount(), 0);
  assert.equal(queryUsers.mock.callCount(), 0);
});

test("a patient scope can constrain the record query itself", async () => {
  await signIn();
  const scope = await patientOwnershipScope(
    patientProfileId,
    "glucose:manage-own",
    glucoseReadings.patientId,
  );
  const { sql, params } = new QueryBuilder()
    .select({ id: glucoseReadings.id })
    .from(glucoseReadings)
    .where(scope)
    .toSQL();
  assert.match(
    sql,
    /from "glucose_readings" where "glucose_readings"\."patient_id" in \(select "id" from "patient_profiles"/,
  );
  assert.deepEqual(params, [patientProfileId, applicationUser.id]);
  assert.equal(queryUsers.mock.callCount(), 0);
});

const assignedPatient = {
  patientId: patientProfileId,
  providerId: applicationUser.id,
  status: "ACTIVE",
  careScope: "MEDICAL" as string | null,
  revokedAt: null as Date | null,
};

const targetPatientSubject = "68670c47-ff19-4d17-aac3-6c13ee217c2d";
const targetPatientUserId = "bd9a772f-71ef-4f1c-b358-575955c6b35c";

function mockTargetPatient(role = "PATIENT", enabled = true) {
  const target = {
    Username: "canonical-patient",
    Enabled: enabled,
    UserStatus: "CONFIRMED" as const,
    UserAttributes: [
      { Name: "sub", Value: targetPatientSubject },
      { Name: "email", Value: "target@example.test" },
      { Name: "email_verified", Value: "true" },
    ],
  };
  listDirectoryUsers.mock.mockImplementation(async () => ({
    Users: [{ ...target, Attributes: target.UserAttributes }],
  }));
  adminGetUser.mock.mockImplementation(async ({ input }) =>
    input.Username === target.Username
      ? target
      : {
          Username: "synthetic-user",
          Enabled: true,
          UserAttributes: [
            { Name: "sub", Value: sub },
            { Name: "email_verified", Value: "true" },
          ],
        },
  );
  listGroups.mock.mockImplementation(async ({ input }) => ({
    Groups: [
      { GroupName: input.Username === target.Username ? role : tokenRole },
    ],
  }));
  queryUsers.mock.mockImplementationOnce(async () => ({
    rows: [[targetPatientUserId, targetPatientSubject]],
  }));
}

const assignmentScenarios = [
  [
    "assigned doctor",
    "DOCTOR",
    "prescriptions:manage-assigned",
    assignedPatient,
    true,
  ],
  [
    "assigned nutritionist",
    "NUTRITIONIST",
    "nutrition:analyze-assigned",
    { ...assignedPatient, careScope: "NUTRITION" },
    true,
  ],
  [
    "assigned nutritionist managing diet plans",
    "NUTRITIONIST",
    "diet-plans:manage-assigned",
    { ...assignedPatient, careScope: "NUTRITION" },
    true,
  ],
  ["unassigned doctor", "DOCTOR", "patients:view-assigned", null, false],
  [
    "doctor using a nutrition assignment after a role change",
    "DOCTOR",
    "patients:view-assigned",
    { ...assignedPatient, careScope: "NUTRITION" },
    false,
  ],
  [
    "nutritionist using a medical assignment after a role change",
    "NUTRITIONIST",
    "patients:view-assigned",
    assignedPatient,
    false,
  ],
  [
    "unclassified assignment",
    "DOCTOR",
    "patients:view-assigned",
    { ...assignedPatient, careScope: null },
    false,
  ],
  [
    "unassigned nutritionist",
    "NUTRITIONIST",
    "patients:view-assigned",
    null,
    false,
  ],
  [
    "pending assignment",
    "DOCTOR",
    "patients:view-assigned",
    { ...assignedPatient, status: "PENDING" },
    false,
  ],
  [
    "revoked assignment",
    "DOCTOR",
    "patients:view-assigned",
    { ...assignedPatient, status: "REVOKED", revokedAt: new Date(0) },
    false,
  ],
  [
    "unknown assignment status",
    "DOCTOR",
    "patients:view-assigned",
    { ...assignedPatient, status: "UNKNOWN" },
    false,
  ],
  [
    "active assignment with a revocation timestamp",
    "DOCTOR",
    "patients:view-assigned",
    { ...assignedPatient, revokedAt: new Date(0) },
    false,
  ],
  [
    "another provider's assignment",
    "DOCTOR",
    "patients:view-assigned",
    { ...assignedPatient, providerId: otherProviderId },
    false,
  ],
  [
    "assignment to another profile",
    "DOCTOR",
    "patients:view-assigned",
    { ...assignedPatient, patientId: otherProfileId },
    false,
  ],
] as const satisfies ReadonlyArray<
  readonly [
    string,
    "DOCTOR" | "NUTRITIONIST",
    ProviderRecordPermission,
    typeof assignedPatient | null,
    boolean,
  ]
>;

for (const [
  scenario,
  role,
  operation,
  assignment,
  permitted,
] of assignmentScenarios) {
  test(`provider assignment authorization handles ${scenario}`, async () => {
    const path =
      role === "DOCTOR" ? "/doctor/dashboard" : "/nutritionist/dashboard";
    useCognitoRole(role);
    await signIn(authResult(), path);
    mockTargetPatient();
    queryUsers.mock.mockImplementationOnce(
      async (_query, [profileId, providerId, status, careScope]) => ({
        rows:
          assignment &&
          assignment.patientId === profileId &&
          assignment.providerId === providerId &&
          assignment.status === status &&
          assignment.careScope === careScope &&
          assignment.revokedAt === null
            ? [[patientProfileId]]
            : [],
      }),
      1,
    );
    const result = requireActiveCareAssignment(patientProfileId, operation);
    if (permitted) await result;
    else await assert.rejects(result, accessFailure("forbidden", 403));
    assert.equal(queryUsers.mock.callCount(), 2);
    const call = queryUsers.mock.calls[1]?.arguments;
    assert.ok(call);
    const [{ text }, params] = call;
    assert.match(
      text,
      /^select "id" from "patient_profiles" where "patient_profiles"\."id" in \(select "patient_profiles"\."id"/,
    );
    assert.match(
      text,
      /"care_assignments"\."patient_id" = "patient_profiles"\."id"/,
    );
    assert.match(
      text,
      /"patient_profiles"\."id" = \$1 and "care_assignments"\."provider_id" = \$2 and "care_assignments"\."status" = \$3 and "care_assignments"\."revoked_at" is null and "care_assignments"\."care_scope" = \$4/,
    );
    assert.deepEqual(params, [
      patientProfileId,
      applicationUser.id,
      "ACTIVE",
      role === "DOCTOR" ? "MEDICAL" : "NUTRITION",
      targetPatientUserId,
      applicationUser.id,
      targetPatientSubject,
      sub,
      1,
    ]);
    assert.match(
      text,
      /"care_assignments"\."provider_id" in \(select "id" from "users" where "users"\."cognito_sub" = \$8\)/,
    );
    assert.ok(!text.includes(patientProfileId));
    assert.ok(!text.includes(applicationUser.id));
  });
}

for (const [role, enabled] of [
  ["PATIENT", false],
  ["DOCTOR", true],
] as const) {
  test(`professional access denies target role ${role} with enabled=${enabled}`, async () => {
    useCognitoRole("DOCTOR");
    await signIn(authResult(), "/doctor/dashboard");
    mockTargetPatient(role, enabled);
    await assert.rejects(
      requireActiveCareAssignment(patientProfileId, "patients:view-assigned"),
      accessFailure("forbidden", 403),
    );
    assert.equal(queryUsers.mock.callCount(), 1);
  });
}

test("subject-bound actor enablement independently denies professional access", async () => {
  useCognitoRole("DOCTOR");
  await signIn(authResult(), "/doctor/dashboard");
  enableChallengeAccount(false);
  await assert.rejects(
    requireActiveCareAssignment(patientProfileId, "patients:view-assigned"),
    accessFailure("forbidden", 403),
  );
  assert.equal(queryUsers.mock.callCount(), 0);
});

test("same-role restoration rechecks active scope and cannot restore a revoked relationship", async () => {
  useCognitoRole("DOCTOR");
  await signIn(authResult(), "/doctor/dashboard");
  enableChallengeAccount(false);
  await assert.rejects(
    requireActiveCareAssignment(patientProfileId, "patients:view-assigned"),
    accessFailure("forbidden", 403),
  );
  mockTargetPatient();
  queryUsers.mock.mockImplementationOnce(async (_query, params) => {
    assert.equal(params[2], "ACTIVE");
    assert.equal(params[3], "MEDICAL");
    return { rows: [[patientProfileId]] };
  }, 1);
  await requireActiveCareAssignment(patientProfileId, "patients:view-assigned");
  mockTargetPatient();
  queryUsers.mock.mockImplementationOnce(async () => ({ rows: [] }), 3);
  await assert.rejects(
    requireActiveCareAssignment(patientProfileId, "patients:view-assigned"),
    accessFailure("forbidden", 403),
  );
});

test("professional access fails closed when fresh patient eligibility is unavailable", async () => {
  useCognitoRole("DOCTOR");
  await signIn(authResult(), "/doctor/dashboard");
  mockTargetPatient();
  listDirectoryUsers.mock.mockImplementation(async () => {
    throw new Error("synthetic provider outage");
  });
  await assert.rejects(
    requireActiveCareAssignment(patientProfileId, "patients:view-assigned"),
    accessFailure("unavailable", 503),
  );
  assert.equal(queryUsers.mock.callCount(), 1);
});

const assignmentId = "f5719376-c04b-4ec0-9047-e19053975fbc";
const targetProviderSubject = "643adf9e-3339-4c6c-a989-c69f114fce7d";
const creationIntent = {
  patientProfileId,
  providerUserId: otherProviderId,
  providerRole: "DOCTOR",
};

function mockAssignmentAdminTargets(providerEnabled = true) {
  const subjects = {
    "canonical-patient": targetPatientSubject,
    "canonical-provider": targetProviderSubject,
  };
  function attributes(subject: string) {
    return [
      { Name: "sub", Value: subject },
      { Name: "email", Value: "synthetic-eligibility@example.test" },
      { Name: "email_verified", Value: "true" },
    ];
  }
  listDirectoryUsers.mock.mockImplementation(async ({ input }) => ({
    Users: Object.entries(subjects)
      .filter(([, subject]) => input.Filter === `sub = "${subject}"`)
      .map(([Username, subject]) => ({
        Username,
        Attributes: attributes(subject),
      })),
  }));
  adminGetUser.mock.mockImplementation(async ({ input }) => ({
    Username: input.Username,
    UserStatus: "CONFIRMED",
    Enabled: input.Username !== "canonical-provider" || providerEnabled,
    UserAttributes: attributes(
      input.Username === "canonical-provider"
        ? targetProviderSubject
        : input.Username === "canonical-patient"
          ? targetPatientSubject
          : sub,
    ),
  }));
  listGroups.mock.mockImplementation(async ({ input }) => ({
    Groups: [
      {
        GroupName:
          input.Username === "canonical-provider"
            ? "DOCTOR"
            : input.Username === "canonical-patient"
              ? "PATIENT"
              : tokenRole,
      },
    ],
  }));
}

test("ADMIN creates, views, activates, revokes and replaces an assignment with sanitized audit", async (t) => {
  const audit = t.mock.method(console, "info", () => {});
  useCognitoRole("ADMIN");
  await signIn(authResult(), "/admin/dashboard");
  mockAssignmentAdminTargets();
  let status: string | undefined;
  let id = assignmentId;
  let creationCount = 0;
  queryUsers.mock.mockImplementation(async ({ text }) => {
    if (/^(begin|commit)$/.test(text)) return { rows: [] };
    if (text.endsWith("for share")) return { rows: [[patientProfileId]] };
    if (text.includes('from "patient_profiles"'))
      return { rows: [[targetPatientUserId, targetPatientSubject]] };
    if (text.includes('from "users"'))
      return { rows: [[otherProviderId, targetProviderSubject]] };
    if (text.startsWith("insert")) {
      status = "PENDING";
      if (++creationCount === 2) id = otherProfileId;
    } else if (text.startsWith("update")) {
      status = text.includes("clock_timestamp") ? "REVOKED" : "ACTIVE";
    }
    return {
      rows: status
        ? [
            [
              id,
              patientProfileId,
              otherProviderId,
              status,
              "MEDICAL",
              "2026-12-15T01:00:00Z",
              status === "REVOKED" ? "2026-12-16T01:00:00Z" : null,
            ],
          ]
        : [],
    };
  });
  const created = await createAssignment(creationIntent);
  assert.equal(created.status, "success");
  assert.equal("assignment" in created && created.assignment.status, "PENDING");
  assert.equal((await getAssignmentDetail(assignmentId)).status, "success");
  assert.equal(
    (await activateAssignment({ assignmentId, expectedStatus: "PENDING" }))
      .status,
    "success",
  );
  assert.equal(
    (await revokeAssignment({ assignmentId, expectedStatus: "PENDING" }))
      .status,
    "stale",
  );

  listDirectoryUsers.mock.mockImplementation(async () => {
    throw new Error("target unavailable");
  });
  const revoked = await revokeAssignment({
    assignmentId,
    expectedStatus: "ACTIVE",
  });
  assert.equal(revoked.status, "success");
  const repeat = await revokeAssignment({
    assignmentId,
    expectedStatus: "ACTIVE",
  });
  assert.equal(repeat.status, "already-revoked");
  assert.equal("assignment" in repeat && repeat.assignment.status, "REVOKED");
  assert.equal(
    (await activateAssignment({ assignmentId, expectedStatus: "PENDING" }))
      .status,
    "stale",
  );
  mockAssignmentAdminTargets();
  const replacement = await createAssignment(creationIntent);
  assert.equal(replacement.status, "success");
  assert.equal(
    "assignment" in replacement && replacement.assignment.id,
    otherProfileId,
  );
  assert.match(
    JSON.stringify(audit.mock.calls[0]?.arguments),
    /"outcome":"success"/,
  );
  assert.match(
    JSON.stringify(audit.mock.calls[0]?.arguments),
    new RegExp(assignmentId),
  );
  assert.doesNotMatch(
    JSON.stringify(audit.mock.calls.map(({ arguments: args }) => args)),
    /synthetic-eligibility|@example|canonical-provider|target unavailable|password|token/i,
  );
});

test("ADMIN can cancel an unclassified pending assignment even if the targets cannot be verified", async (t) => {
  const audit = t.mock.method(console, "info", () => {});
  useCognitoRole("ADMIN");
  await signIn(authResult(), "/admin/dashboard");
  enableChallengeAccount();
  queryUsers.mock.mockImplementation(async ({ text }) => {
    if (/^(begin|commit)$/.test(text)) return { rows: [] };
    const revoked = text.startsWith("update");
    return {
      rows: [
        [
          assignmentId,
          patientProfileId,
          otherProviderId,
          revoked ? "REVOKED" : "PENDING",
          null,
          "2026-12-15T01:00:00Z",
          revoked ? "2026-12-16T01:00:00Z" : null,
        ],
      ],
    };
  });
  assert.equal(
    (await activateAssignment({ assignmentId, expectedStatus: "PENDING" }))
      .status,
    "unclassified",
  );
  assert.equal(
    (await revokeAssignment({ assignmentId, expectedStatus: "PENDING" }))
      .status,
    "success",
  );
  assert.equal(listDirectoryUsers.mock.callCount(), 0);
  assert.match(
    JSON.stringify(audit.mock.calls[1]?.arguments),
    /"action":"cancel"/,
  );
});

test("disabled and non-ADMIN sessions cannot mutate assignments", async (t) => {
  t.mock.method(console, "info", () => {});
  useCognitoRole("DOCTOR");
  await signIn(authResult(), "/doctor/dashboard");
  enableChallengeAccount();
  assert.equal((await createAssignment(creationIntent)).status, "forbidden");
  useCognitoRole("ADMIN");
  await signIn(authResult(), "/admin/dashboard");
  enableChallengeAccount(false);
  assert.equal((await createAssignment(creationIntent)).status, "forbidden");
  assert.equal(queryUsers.mock.callCount(), 0);
});

test("activation checks target eligibility and creation compares the patient owner UUID for self-assignment", async (t) => {
  t.mock.method(console, "info", () => {});
  useCognitoRole("ADMIN");
  await signIn(authResult(), "/admin/dashboard");
  mockAssignmentAdminTargets(false);
  queryUsers.mock.mockImplementation(async ({ text }) => {
    assert.doesNotMatch(text, /^(begin|insert|update)/);
    if (text.includes('from "patient_profiles"'))
      return { rows: [[targetPatientUserId, targetPatientSubject]] };
    if (text.includes('from "users"'))
      return { rows: [[otherProviderId, targetProviderSubject]] };
    return {
      rows: [
        [
          assignmentId,
          patientProfileId,
          otherProviderId,
          "PENDING",
          "MEDICAL",
          "2026-12-15T01:00:00Z",
          null,
        ],
      ],
    };
  });
  const rejected = await activateAssignment({
    assignmentId,
    expectedStatus: "PENDING",
  });
  assert.equal(rejected.status, "ineligible");
  assert.equal("party" in rejected && rejected.party, "provider");
  queryUsers.mock.mockImplementation(async () => ({
    rows: [[targetPatientUserId, targetPatientSubject]],
  }));
  const result = await createAssignment({
    ...creationIntent,
    providerUserId: targetPatientUserId,
  });
  assert.equal(result.status, "self-assignment");
});

for (const [role, path, operation] of [
  ["NUTRITIONIST", "/nutritionist/dashboard", "prescriptions:manage-assigned"],
  ["DOCTOR", "/doctor/dashboard", "diet-plans:manage-assigned"],
  ["ADMIN", "/admin/dashboard", "patients:view-assigned"],
  ["PATIENT", "/patient/dashboard", "patients:view-assigned"],
] as const) {
  test(`${role} cannot use an assignment to obtain ${operation}`, async () => {
    useCognitoRole(role);
    await signIn(authResult(), path);
    enableChallengeAccount();
    await assert.rejects(
      requireActiveCareAssignment(patientProfileId, operation),
      accessFailure("forbidden", 403),
    );
    await assert.rejects(
      requireActiveCareAssignment(
        patientProfileId,
        "account:view-own" as ProviderRecordPermission,
      ),
      accessFailure("forbidden", 403),
    );
    assert.equal(queryUsers.mock.callCount(), 0);
  });
}

test("a disabled provider cannot reach the assignment query", async () => {
  useCognitoRole("DOCTOR");
  await signIn(authResult(), "/doctor/dashboard");
  disableAccount();
  await assert.rejects(
    requireActiveCareAssignment(patientProfileId, "patients:view-assigned"),
    accessFailure("unauthenticated", 401),
  );
  assert.equal(queryUsers.mock.callCount(), 0);
});

test("a scoped record query failure returns a typed retry response and preserves cookies", async () => {
  await signIn();
  const previousCookies = [...cookieJar];
  queryUsers.mock.mockImplementationOnce(async () => {
    throw new Error("synthetic-private-db-detail");
  });
  await assert.rejects(
    requirePatientOwnership(patientProfileId, "glucose:manage-own"),
    accessFailure("unavailable", 503),
  );
  assert.deepEqual([...cookieJar], previousCookies);
});

const patientOnboardingInput = {
  dateOfBirth: "2000-02-29",
  diabetesType: "UNKNOWN",
} as const;
// Columns: birth, type, diagnosis, height, weight, completed, contact, target min, target max.
const patientInitialProfileRow = [
  null,
  "UNKNOWN",
  null,
  null,
  null,
  null,
  null,
  null,
  null,
];
const patientCompleteProfileRow = [
  "2000-02-29",
  "UNKNOWN",
  null,
  null,
  null,
  "2026-12-16T12:00:00.000Z",
  null,
  null,
  null,
];

test("Cognito mode allows clinical onboarding without a DOB and rejects personal fields on health actions", async (t) => {
  process.env.COGNITO_PROFILE_ENABLED = "true";
  t.after(() => {
    delete process.env.COGNITO_PROFILE_ENABLED;
  });
  getUser.mock.mockImplementation(async () => ({
    Username: "synthetic-user",
    UserAttributes: [
      { Name: "sub", Value: sub },
      { Name: "name", Value: applicationUser.fullName },
    ],
  }));
  await signIn();
  assert.equal(
    (await submitPatientProfile(idle, { dateOfBirth: "2000-01-01" })).status,
    "error",
  );
  assert.equal(
    (await submitPatientProfile(idle, { contactNumber: "+9779800000000" }))
      .status,
    "error",
  );
  assert.equal(queryUsers.mock.callCount(), 0);
  queryUsers.mock.mockImplementation(async ({ text }, params) => {
    if (text.endsWith("for update"))
      return { rows: [patientInitialProfileRow] };
    if (text.startsWith('update "patient_profiles"')) {
      assert.deepEqual(params, ["UNKNOWN", applicationUser.id]);
      assert.doesNotMatch(
        text.split(" where ")[0],
        /date_of_birth|contact_number/,
      );
      return {
        rows: [
          [null, "UNKNOWN", null, null, null, "2026-12-16T12:00:00Z", null],
        ],
      };
    }
    return { rows: [] };
  });
  await assert.rejects(
    submitPatientOnboarding(idle, { diabetesType: "UNKNOWN" }),
    (error: unknown) =>
      error instanceof Error &&
      "digest" in error &&
      typeof error.digest === "string" &&
      /NEXT_REDIRECT;(push|replace);\/patient\/profile;/.test(error.digest),
  );
});

test("patient health reads and mutations deny signed-out and disabled accounts", async () => {
  const denied = async () => {
    assert.equal((await getOwnPatientProfile()).status, "denied");
    assert.equal((await getOwnOnboardingState()).status, "denied");
    assert.equal(
      (await submitPatientOnboarding(idle, patientOnboardingInput)).status,
      "error",
    );
    assert.equal(
      (await submitPatientProfile(idle, { heightCm: "170" })).status,
      "error",
    );
    assert.equal(queryUsers.mock.callCount(), 0);
  };
  await denied();
  await assert.rejects(
    PatientHealthPage({ mode: "onboarding" }),
    redirectTo("/login"),
  );
  await signIn();
  disableAccount();
  await denied();
});

for (const [role, path] of dashboardRoutes.filter(
  ([role]) => role !== "PATIENT",
)) {
  test(`${role} cannot open or mutate patient health setup and retains Account access`, async () => {
    useCognitoRole(role);
    await signIn(authResult(), path);
    assert.equal((await getOwnPatientProfile()).status, "denied");
    assert.equal(
      (await submitPatientOnboarding(idle, patientOnboardingInput)).status,
      "error",
    );
    assert.equal(
      (await submitPatientProfile(idle, { diabetesType: "TYPE_2" })).status,
      "error",
    );
    for (const mode of ["onboarding", "profile"] as const) {
      const markup = renderWithAppRouter(await PatientHealthPage({ mode }));
      assert.match(markup, /Access denied/);
      assert.ok(markup.includes(`data-destination="${path}"`));
      assert.doesNotMatch(markup, /dateOfBirth|Diagnosis date/);
    }
    const account = renderWithAppRouter(await AccountDetails());
    assert.match(account, /Edit profile/);
    assert.doesNotMatch(account, /data-destination="\/patient\/profile"/);
    assert.equal(queryUsers.mock.callCount(), 0);
  });
}

test("patient health operations recheck the current Cognito role and refuse stale claims", async () => {
  await signIn();
  useCognitoRole("DOCTOR");
  assert.equal((await getOwnPatientProfile()).status, "denied");
  assert.equal(
    (await submitPatientProfile(idle, { weightKg: "72" })).status,
    "error",
  );
  assert.equal(queryUsers.mock.callCount(), 0);
});

test("patient health actions reject protected fields, missing required inputs and a missing Origin", async () => {
  await signIn();
  for (const data of [
    {},
    { dateOfBirth: "2000-02-29" },
    { ...patientOnboardingInput, role: "ADMIN" },
    { ...patientOnboardingInput, userId: otherProviderId },
    { ...patientOnboardingInput, patientId: otherProfileId },
    { ...patientOnboardingInput, cognitoSub: applicationUser.cognitoSub },
    { ...patientOnboardingInput, onboardingCompletedAt: "2026-12-16" },
  ])
    assert.equal((await submitPatientOnboarding(idle, data)).status, "error");

  assert.equal(
    (await submitPatientProfile(idle, { dateOfBirth: null })).status,
    "error",
  );
  assert.equal(
    (await submitPatientProfile(idle, { targetGlucoseMin: "-90" })).status,
    "error",
  );
  requestHeaders.delete("origin");
  assert.equal(
    (await submitPatientOnboarding(idle, patientOnboardingInput)).status,
    "error",
  );
  assert.equal(queryUsers.mock.callCount(), 0);
  assert.equal(revalidatePath.mock.callCount(), 0);
});

test("an initialized or missing health profile leaves the patient dashboard and Account available", async () => {
  await signIn();
  for (const rows of [[[false]], []]) {
    queryUsers.mock.mockImplementation(async ({ text }) => ({
      rows: text.includes('"onboarding_completed_at"') ? rows : [],
    }));
    const dashboard = renderWithAppRouter(await PatientDashboardPage());
    assert.match(dashboard, /Complete your health profile/);
    assert.match(dashboard, /data-destination="\/patient\/onboarding"/);
    assert.match(dashboard, /Personal health overview/);
    // Account and sign-out are in the header's account menu.
    assert.doesNotMatch(dashboard, /Sign out|data-destination="\/account"/);
  }
  assert.match(
    renderWithAppRouter(await AccountDetails()),
    /<button[^>]*>Edit profile<\/button>/,
  );
});

test("the onboarding form starts with saved personal details and a way to complete later", async () => {
  await signIn();
  queryUsers.mock.mockImplementationOnce(async () => ({
    rows: [patientInitialProfileRow],
  }));
  const markup = renderWithAppRouter(
    await PatientHealthPage({ mode: "onboarding" }),
  );
  assert.match(markup, /Tell us a little about yourself to get started\./);
  assert.match(markup, /Step 1 of 3/);
  assert.match(markup, /Personal information/);
  assert.ok(markup.includes(applicationUser.fullName));
  assert.match(markup, /aria-|<label/);
  assert.match(
    markup,
    /required=""[^>]*type="date"|type="date"[^>]*required=""/,
  );
  assert.match(
    markup,
    /data-destination="\/patient\/dashboard"[^>]*>Complete later/,
  );
  assert.doesNotMatch(markup, /Not sure|UNKNOWN/);
  assert.equal(queryUsers.mock.callCount(), 1);
});

test("Cognito suggests an unconfirmed calendar birthdate and later sign-in keeps the saved name and DOB", async () => {
  getUser.mock.mockImplementation(async () => ({
    Username: "synthetic-user",
    UserAttributes: [
      { Name: "sub", Value: sub },
      { Name: "birthdate", Value: "2001-03-04" },
    ],
  }));
  await signIn();
  let storedRow = patientInitialProfileRow;
  const updatedName = "Synthetic Edited Name";
  queryUsers.mock.mockImplementation(async ({ text }, params) => {
    if (text.startsWith('update "users"')) {
      assert.deepEqual(params, [updatedName, applicationUser.id, sub]);
      return { rows: [[applicationUser.id]] };
    }
    if (text.startsWith('update "patient_profiles"')) {
      assert.deepEqual(params, ["2000-02-29", "UNKNOWN", applicationUser.id]);
      storedRow = patientCompleteProfileRow;
    }
    return { rows: [storedRow] };
  });
  const suggested = renderWithAppRouter(
    await PatientHealthPage({ mode: "onboarding" }),
  );
  assert.match(suggested, /value="2001-03-04"/);
  assert.equal(storedRow[0], null);
  await assert.rejects(
    submitPatientOnboarding(idle, patientOnboardingInput),
    (error: unknown) =>
      error instanceof Error &&
      "digest" in error &&
      typeof error.digest === "string" &&
      /NEXT_REDIRECT;(push|replace);\/patient\/profile;/.test(error.digest),
  );
  assert.equal(
    (await submitProfile(sub, idle, profileForm(updatedName))).status,
    "saved",
  );
  findUserByCognitoSub.mock.mockImplementation(async () => ({
    ...applicationUser,
    fullName: updatedName,
  }));
  lockUserByCognitoSub.mock.mockImplementation(async () => ({
    ...applicationUser,
    fullName: updatedName,
  }));
  await signIn();
  const account = renderWithAppRouter(await AccountDetails());
  const health = renderWithAppRouter(
    await PatientHealthPage({ mode: "profile" }),
  );
  assert.match(account, /Synthetic Edited Name/);
  assert.match(health, /value="2000-02-29"/);
  assert.doesNotMatch(health, /2001-03-04/);
});

test("the contact number is normalized, cleared, and restricted to the signed-in patient's row", async () => {
  await signIn();
  const contact = "+977 980-000-0000";
  assert.equal(
    (
      await submitPatientProfile(idle, {
        contactNumber: contact,
        userId: otherProviderId,
      })
    ).status,
    "error",
  );
  assert.equal(queryUsers.mock.callCount(), 0);
  let contactNumber: string | null = null;
  queryUsers.mock.mockImplementation(async ({ text }, params) => {
    if (text.endsWith("for update")) {
      assert.deepEqual(params, [applicationUser.id]);
    }
    if (text.startsWith('update "patient_profiles"')) {
      assert.match(
        text,
        /set "contact_number" = \$1 where "patient_profiles"\."user_id" = \$2/,
      );
      assert.equal(params?.[1], applicationUser.id);
      contactNumber = params?.[0] === null ? null : String(params?.[0]);
    }
    return {
      rows: [
        [...patientCompleteProfileRow.slice(0, 6), contactNumber, null, null],
      ],
    };
  });
  const saved = await submitPatientProfile(idle, { contactNumber: contact });
  assert.equal(
    saved.status === "saved" && saved.profile.contactNumber,
    "+9779800000000",
  );
  const cleared = await submitPatientProfile(idle, { contactNumber: "" });
  assert.equal(
    cleared.status === "saved" && cleared.profile.contactNumber,
    null,
  );
});

test("incomplete profile details hide default UNKNOWN and require explicit onboarding", async () => {
  await signIn();
  queryUsers.mock.mockImplementationOnce(async () => ({
    rows: [patientInitialProfileRow],
  }));
  const markup = renderWithAppRouter(
    await PatientHealthPage({ mode: "profile" }),
  );
  assert.match(markup, /Setup incomplete/);
  assert.match(markup, /data-destination="\/patient\/onboarding"/);
  assert.doesNotMatch(markup, /Not sure|UNKNOWN|Save changes/);
});

test("successful onboarding invalidates profile and dashboard, and the dashboard reminder disappears", async () => {
  await signIn();
  let row = patientInitialProfileRow;
  queryUsers.mock.mockImplementation(async ({ text }, params) => {
    if (text.startsWith("update")) {
      assert.match(text, /"onboarding_completed_at" = clock_timestamp\(\)/);
      assert.deepEqual(params, [
        patientOnboardingInput.dateOfBirth,
        patientOnboardingInput.diabetesType,
        applicationUser.id,
      ]);
      row = patientCompleteProfileRow;
      return { rows: [row] };
    }
    if (text.startsWith("select")) {
      assert.deepEqual(params, [applicationUser.id]);
      return {
        rows: text.includes("is not null") ? [[row[5] !== null]] : [row],
      };
    }
    return { rows: [] };
  });
  await assert.rejects(
    submitPatientOnboarding(idle, patientOnboardingInput),
    (error: unknown) =>
      error instanceof Error &&
      "digest" in error &&
      typeof error.digest === "string" &&
      /^NEXT_REDIRECT;(push|replace);\/patient\/profile;/.test(error.digest),
  );
  assert.deepEqual(
    revalidatePath.mock.calls.map(({ arguments: params }) => params[0]),
    ["/patient/dashboard", "/patient/profile"],
  );
  const profile = renderWithAppRouter(
    await PatientHealthPage({ mode: "profile" }),
  );
  assert.match(profile, /Health profile setup complete/);
  assert.match(profile, /Not sure/);
  assert.doesNotMatch(profile, new RegExp(applicationUser.id));
  await assert.rejects(
    PatientHealthPage({ mode: "onboarding" }),
    redirectTo("/patient/profile"),
  );
  const dashboard = renderWithAppRouter(await PatientDashboardPage());
  assert.match(dashboard, /Personal health overview/);
  assert.doesNotMatch(dashboard, /Complete your health profile/);
});

test("the health profile edit action returns current values and refreshes the page", async () => {
  await signIn();
  queryUsers.mock.mockImplementation(async ({ text }, params) => {
    if (text.endsWith("for update"))
      return { rows: [patientCompleteProfileRow] };
    if (text.startsWith("update")) {
      assert.match(
        text,
        /set "height_cm" = \$1 where "patient_profiles"."user_id" = \$2 returning/,
      );
      assert.deepEqual(params, ["172", applicationUser.id]);
      const row = [...patientCompleteProfileRow];
      row[3] = "172.00";
      return { rows: [row] };
    }
    return { rows: [] };
  });
  const response = await submitPatientProfile(idle, { heightCm: "172" });
  assert.deepEqual(response, {
    status: "saved",
    profile: {
      ...patientOnboardingInput,
      diagnosisDate: null,
      heightCm: "172.00",
      weightKg: null,
      contactNumber: null,
      targetGlucoseMin: null,
      targetGlucoseMax: null,
    },
  });
  assert.equal(refresh.mock.callCount(), 1);
});

test("the health profile target range needs both values with the highest above the lowest", async () => {
  await signIn();
  const saved = [...patientCompleteProfileRow];
  saved[7] = "80.00";
  saved[8] = "160.00";
  let updates = 0;
  queryUsers.mock.mockImplementation(async ({ text }, params) => {
    if (text.endsWith("for update")) return { rows: [saved] };
    if (text.startsWith("update")) {
      updates++;
      assert.match(text, /set "target_glucose_max" = \$1 /);
      assert.deepEqual(params, ["150", applicationUser.id]);
      return { rows: [[...saved.slice(0, 8), "150.00"]] };
    }
    return { rows: [] };
  });
  for (const [input, field] of [
    [{ targetGlucoseMax: "" }, "targetGlucoseMax"],
    [{ targetGlucoseMin: "" }, "targetGlucoseMin"],
    [{ targetGlucoseMax: "80" }, "targetGlucoseMax"],
    [{ targetGlucoseMin: "170" }, "targetGlucoseMax"],
  ] as const) {
    const result = await submitPatientProfile(idle, input);
    assert.equal(result.status, "error");
    assert.ok(result.status === "error" && result.fieldErrors?.[field]?.length);
  }
  assert.equal(updates, 0);
  const response = await submitPatientProfile(idle, {
    targetGlucoseMax: "150",
  });
  assert.equal(response.status, "saved");
  assert.equal(
    response.status === "saved" && response.profile.targetGlucoseMax,
    "150.00",
  );
  assert.equal(updates, 1);
});

test("health database failures retain the dashboard and give generic feedback without marking setup complete", async () => {
  await signIn();
  queryUsers.mock.mockImplementation(async () => {
    throw new Error("Synthetic private database detail");
  });
  assert.deepEqual(await getOwnPatientProfile(), { status: "unavailable" });
  assert.deepEqual(
    await submitPatientOnboarding(idle, patientOnboardingInput),
    {
      status: "error",
      message: "We couldn't save your health profile. Try again.",
    },
  );
  assert.equal(revalidatePath.mock.callCount(), 0);
  const dashboard = renderWithAppRouter(await PatientDashboardPage());
  assert.match(
    dashboard,
    /Health profile setup status is temporarily unavailable/,
  );
  assert.match(dashboard, /Personal health overview/);
  assert.doesNotMatch(dashboard, /Synthetic private database detail/);
});

const glucoseInput = {
  glucoseMgDl: "123.45",
  context: "AFTER_MEAL",
  notes: "Synthetic note",
};

test("glucose validation rejects invalid decimals and context without querying PostgreSQL", async () => {
  await signIn();
  for (const glucoseMgDl of ["0", "0.00", "-1", "123.456", "100000"]) {
    const result = await submitGlucoseReading(idle, {
      ...glucoseInput,
      glucoseMgDl,
    });
    assert.equal(result.status, "error");
    assert.ok(result.fieldErrors?.glucoseMgDl?.length);
  }
  const result = await submitGlucoseReading(idle, {
    ...glucoseInput,
    context: "UNKNOWN",
  });
  assert.equal(result.status, "error");
  assert.ok(result.fieldErrors?.context?.length);
  assert.equal(queryUsers.mock.callCount(), 0);
  assert.equal(refresh.mock.callCount(), 0);
});

test("glucose writes reject supplied ownership IDs and measurement times", async () => {
  await signIn();
  for (const extraField of [
    { patientId: otherProfileId },
    { userId: otherProviderId },
    { measuredAt: "2026-12-15T08:00:00Z" },
  ]) {
    assert.equal(
      (await submitGlucoseReading(idle, { ...glucoseInput, ...extraField }))
        .status,
      "error",
    );
  }
  assert.equal(queryUsers.mock.callCount(), 0);
});

test("glucose denies signed-out, non-patient and missing-origin submissions", async () => {
  await assert.rejects(PatientGlucosePage(), redirectTo("/login"));
  assert.equal(
    (await submitGlucoseReading(idle, glucoseInput)).status,
    "error",
  );

  useCognitoRole("DOCTOR");
  await signIn(authResult(), "/doctor/dashboard");
  const deniedPage = renderWithAppRouter(await PatientGlucosePage());
  assert.match(deniedPage, /Access denied/);
  assert.match(deniedPage, /data-destination="\/doctor\/dashboard"/);
  assert.equal(
    (await submitGlucoseReading(idle, glucoseInput)).status,
    "error",
  );

  useCognitoRole("PATIENT");
  await signIn();
  requestHeaders.delete("origin");
  assert.equal(
    (await submitGlucoseReading(idle, glucoseInput)).status,
    "error",
  );
  assert.equal(queryUsers.mock.callCount(), 0);
  assert.equal(refresh.mock.callCount(), 0);
});

const requiredMeal = {
  mealType: "BREAKFAST",
  foodName: "  Oats  ",
};

test("meal tracking denies signed-out, non-patient and missing-origin requests", async () => {
  await assert.rejects(PatientMealsPage(), redirectTo("/login"));
  assert.equal((await submitMeal(idle, requiredMeal)).status, "error");

  useCognitoRole("DOCTOR");
  await signIn(authResult(), "/doctor/dashboard");
  assert.match(renderWithAppRouter(await PatientMealsPage()), /Access denied/);
  assert.equal((await submitMeal(idle, requiredMeal)).status, "error");

  useCognitoRole("PATIENT");
  await signIn();
  requestHeaders.delete("origin");
  assert.equal((await submitMeal(idle, requiredMeal)).status, "error");
  assert.equal(queryUsers.mock.callCount(), 0);
  assert.equal(refresh.mock.callCount(), 0);
});

test("meal schema and time helpers validate fields reserved for later phases", () => {
  const result = mealSchema.safeParse({
    mealType: "BRUNCH",
    foodName: "a".repeat(256),
    consumedAt: "2026-02-30T08:30",
    calories: "1000000",
    carbohydratesG: "-1",
    proteinG: "0.001",
    fatG: "1e2",
  });
  assert.equal(result.success, false);
  assert.deepEqual(result.error.issues.map((issue) => issue.path[0]).sort(), [
    "calories",
    "carbohydratesG",
    "consumedAt",
    "fatG",
    "foodName",
    "mealType",
    "proteinG",
  ]);
  const valid = mealSchema.parse({
    ...requiredMeal,
    consumedAt: "2026-12-16T08:30",
    calories: "0",
    carbohydratesG: " ",
    fatG: "999999.99",
  });
  assert.equal(valid.calories, "0");
  assert.equal(valid.carbohydratesG, null);
  assert.equal(valid.fatG, "999999.99");
  assert.deepEqual(resolveMealTime("2026-03-08T02:30", "America/New_York"), {
    status: "skipped",
  });
  assert.deepEqual(resolveMealTime("2026-11-01T01:30", "America/New_York"), {
    status: "ambiguous",
  });
});

test("two patients save and reload only their own meals", async () => {
  const secondUser = {
    ...applicationUser,
    id: otherProviderId,
    cognitoSub: "f9eeb291-affc-4b8e-817d-84ba67342230",
  };
  const profiles = new Map([
    [applicationUser.id, patientProfileId],
    [secondUser.id, otherProfileId],
  ]);
  const stored: { profile: string; date: string; row: unknown[] }[] = [];
  await signIn();
  findUserByCognitoSub.mock.mockImplementation(async (subject) => ({
    ...(subject === secondUser.cognitoSub ? secondUser : applicationUser),
    timezone: "Asia/Kathmandu",
  }));
  queryUsers.mock.mockImplementation(async ({ text }, params) => {
    if (text === "begin" || text === "commit") return { rows: [] };
    if (text.startsWith('select "id" from "patient_profiles"')) {
      const profile = profiles.get(String(params?.[0]));
      assert.ok(profile);
      return { rows: [[profile]] };
    }
    if (text.startsWith('insert into "meal_logs"')) {
      assert.match(text, /clock_timestamp\(\).*returning "id"$/);
      const [profile, type, food, calories, carbs, protein, fat, notes] =
        params ?? [];
      const id = `meal-${stored.length + 1}`;
      const date =
        stored.length === 0
          ? "2026-12-16T02:45:00.000Z"
          : "2026-12-16T08:00:00.000Z";
      stored.push({
        profile: String(profile),
        date,
        row: [id, type, food, date, calories, carbs, protein, fat, notes],
      });
      return { rows: [[id]] };
    }
    assert.match(
      text,
      /from "meal_logs" where "meal_logs"\."patient_id" in \(select "id" from "patient_profiles" where \("patient_profiles"\."id" = \$1 and "patient_profiles"\."user_id" = \$2\)\)/,
    );
    assert.match(text, /order by "meal_logs"\."consumed_at" desc,.*limit \$3$/);
    const [profile, user, limit] = params ?? [];
    assert.equal(profile, profiles.get(String(user)));
    assert.equal(limit, 20);
    return {
      rows: stored
        .filter((meal) => meal.profile === profile)
        .sort((a, b) => b.date.localeCompare(a.date))
        .map(({ row }) => row),
    };
  });

  assert.deepEqual(await submitMeal(idle, requiredMeal), {
    status: "saved",
  });
  assert.deepEqual(
    await submitMeal(idle, {
      ...requiredMeal,
      mealType: "LUNCH",
      foodName: "Soup",
    }),
    { status: "saved" },
  );
  assert.equal(refresh.mock.callCount(), 2);
  assert.deepEqual(
    stored.map(({ profile, row }) => [profile, ...row.slice(1)]),
    [
      [
        patientProfileId,
        "BREAKFAST",
        "Oats",
        "2026-12-16T02:45:00.000Z",
        null,
        null,
        null,
        null,
        null,
      ],
      [
        patientProfileId,
        "LUNCH",
        "Soup",
        "2026-12-16T08:00:00.000Z",
        null,
        null,
        null,
        null,
        null,
      ],
    ],
  );

  const renderMeals = async () =>
    renderDashboardLayout(await PatientMealsPage(), "/patient/meals");
  for (let load = 0; load < 2; load++) {
    const markup = await renderMeals();
    const history = markup.slice(markup.indexOf("Recent meals"));
    assert.match(history, /Soup[\s\S]*Oats/);
    assert.match(history, /dateTime="2026-12-16T08:00:00\.000Z"/);
    assert.doesNotMatch(history, /1:45:00 PM/);
  }

  getUser.mock.mockImplementation(async () => ({
    UserAttributes: [{ Name: "sub", Value: secondUser.cognitoSub }],
    Username: "second-synthetic-user",
  }));
  await signIn(
    authResult({
      AccessToken: access({
        sub: secondUser.cognitoSub,
        username: "second-synthetic-user",
      }),
      IdToken: id({ sub: secondUser.cognitoSub, email: "second@example.test" }),
      RefreshToken: "second-synthetic-refresh",
    }),
  );
  const empty = await renderMeals();
  assert.match(empty, /You have no meals logged yet/);
  assert.doesNotMatch(empty, /Soup|Oats/);

  assert.deepEqual(
    await submitMeal(idle, {
      ...requiredMeal,
      mealType: "SNACK",
      foodName: "Apple",
    }),
    { status: "saved" },
  );
  assert.equal(stored[2]?.profile, otherProfileId);
  const secondHistory = await renderMeals();
  assert.match(secondHistory, /Apple/);
  assert.doesNotMatch(secondHistory, /Soup|Oats/);
});

test("glucose returns a missing-profile error without inserting", async () => {
  await signIn();
  queryUsers.mock.mockImplementation(async () => ({ rows: [] }));
  const result = await submitGlucoseReading(idle, glucoseInput);
  assert.equal(result.status, "error");
  assert.match(result.message, /patient profile is missing/);
  assert.deepEqual(
    queryUsers.mock.calls.map(({ arguments: [query] }) => query.text),
    [
      "begin",
      'select "id" from "patient_profiles" where "patient_profiles"."user_id" = $1 for update',
      "commit",
    ],
  );
  assert.deepEqual(queryUsers.mock.calls[1]?.arguments[1], [
    applicationUser.id,
  ]);
  assert.equal(refresh.mock.callCount(), 0);
});

test("glucose locks the signed-in patient's profile, records server time and refreshes after commit", async () => {
  await signIn();
  const statements: string[] = [];
  queryUsers.mock.mockImplementation(async ({ text }, params) => {
    statements.push(text);
    assert.equal(refresh.mock.callCount(), 0);
    if (text.endsWith("for update")) {
      assert.equal(
        text,
        'select "id" from "patient_profiles" where "patient_profiles"."user_id" = $1 for update',
      );
      assert.deepEqual(params, [applicationUser.id]);
      // The profile fixture has no onboarding completion or health details.
      disableAccount();
      return { rows: [[patientProfileId]] };
    }
    if (text.startsWith("insert")) {
      assert.match(
        text,
        /^insert into "glucose_readings".*clock_timestamp\(\).*returning "id"$/,
      );
      assert.deepEqual(params, [
        patientProfileId,
        glucoseInput.glucoseMgDl,
        glucoseInput.context,
        glucoseInput.notes,
      ]);
      return { rows: [[otherProfileId]] };
    }
    return { rows: [] };
  });
  assert.deepEqual(await submitGlucoseReading(idle, glucoseInput), {
    status: "saved",
  });
  assert.deepEqual(
    statements.map((sql) => sql.split(" ")[0]),
    ["begin", "select", "insert", "commit"],
  );
  assert.equal(refresh.mock.callCount(), 1);

  assert.equal(
    (await submitGlucoseReading(idle, glucoseInput)).status,
    "error",
  );
  assert.equal(statements.length, 4);
  assert.equal(refresh.mock.callCount(), 1);
});

test("a failed glucose commit returns an error and does not refresh", async () => {
  await signIn();
  queryUsers.mock.mockImplementation(async ({ text }) => {
    if (text.endsWith("for update")) return { rows: [[patientProfileId]] };
    if (text.startsWith("insert")) return { rows: [[otherProfileId]] };
    if (text === "commit") throw new Error("Synthetic commit failure");
    return { rows: [] };
  });
  const result = await submitGlucoseReading(idle, glucoseInput);
  assert.equal(result.status, "error");
  assert.doesNotMatch(result.message, /Synthetic commit failure/);
  assert.equal(refresh.mock.callCount(), 0);
});

test("recent glucose history applies ownership, order and limit on each page load", async () => {
  await signIn();
  const measuredAt = "2026-12-16T08:00:00.000Z";
  queryUsers.mock.mockImplementation(async ({ text }, params) => {
    if (
      text ===
      'select "id" from "patient_profiles" where "patient_profiles"."user_id" = $1'
    ) {
      assert.deepEqual(params, [applicationUser.id]);
      return { rows: [[patientProfileId]] };
    }
    assert.match(
      text,
      /from "glucose_readings" where "glucose_readings"\."patient_id" in \(select "id" from "patient_profiles" where \("patient_profiles"\."id" = \$1 and "patient_profiles"\."user_id" = \$2\)\)/,
    );
    assert.match(
      text,
      /order by "glucose_readings"\."measured_at" desc, "glucose_readings"\."id" desc limit \$3$/,
    );
    assert.deepEqual(params, [patientProfileId, applicationUser.id, 20]);
    return {
      rows: [
        [otherProfileId, "123.45", "AFTER_MEAL", measuredAt, "Synthetic note"],
      ],
    };
  });
  findUserByCognitoSub.mock.mockImplementation(async () => ({
    ...applicationUser,
    timezone: "Asia/Kathmandu",
  }));
  for (let load = 0; load < 2; load++) {
    const markup = await renderDashboardLayout(
      await PatientGlucosePage(),
      "/patient/glucose",
    );
    assert.match(markup, /Record now/);
    assert.match(markup, /Generate Report/);
    assert.match(markup, /123\.45 mg\/dL/);
    assert.match(markup, /After a meal/);
    assert.match(markup, /dateTime="2026-12-16T08:00:00\.000Z"/);
    assert.doesNotMatch(markup, /1:45:00 PM/);
    assert.match(markup, /Synthetic note/);
  }
  // Each load: the glucose read plus its lookup, and the header's
  // recent-notifications preview.
  assert.equal(queryUsers.mock.callCount(), 6);
});

test("glucose history distinguishes empty and failed reads", async () => {
  await signIn();
  const props = { userId: applicationUser.id };
  queryUsers.mock.mockImplementationOnce(async () => ({ rows: [] }));
  assert.match(
    renderWithAppRouter(await GlucoseHistory(props)),
    /no glucose readings yet/,
  );
  const markup = renderWithAppRouter(await GlucoseHistory(props));
  assert.match(
    markup,
    /Recent readings couldn't be loaded|Recent readings couldn&#x27;t be loaded/,
  );
  assert.doesNotMatch(markup, /Unexpected query|no glucose readings yet/);
});

const submissionId = "74e16380-3c85-4561-be2c-665f283facb1";
const reportEndpoint =
  "https://68tp2c1el7.execute-api.us-east-1.amazonaws.com/reports";

function mockReportAccount() {
  adminGetUser.mock.mockImplementation(async () => ({
    Username: "synthetic-user",
    Enabled: true,
    UserAttributes: [{ Name: "sub", Value: sub }],
  }));
}

function mockReportProfile() {
  queryUsers.mock.mockImplementation(async ({ text }, params) => {
    assert.equal(
      text,
      'select "id" from "patient_profiles" where "patient_profiles"."user_id" = $1',
    );
    assert.deepEqual(params, [applicationUser.id]);
    return { rows: [[patientProfileId]] };
  });
}

for (const newlyProvisioned of [false, true]) {
  const patient = newlyProvisioned ? "newly provisioned" : "existing";
  test(`standard Beanstalk report dry run for the ${patient} patient`, async (t) => {
    if (newlyProvisioned) {
      lockUserByCognitoSub.mock.mockImplementationOnce(async () => undefined);
      createProfile.mock.mockImplementationOnce(async (claims) => ({
        ...applicationUser,
        ...claims,
      }));
    }
    await signIn();
    assert.equal(createProfile.mock.callCount(), Number(newlyProvisioned));
    assert.deepEqual(ensurePatientProfile.mock.calls[0]?.arguments, [
      applicationUser.id,
    ]);
    mockReportAccount();
    mockReportProfile();
    const token = getCookie("access").value;
    const rangeStart = "2026-12-17T17:50:00.000Z";
    const rangeEnd = "2026-12-24T17:50:00.000Z";
    const warn = t.mock.method(console, "warn", () => {});
    const error = t.mock.method(console, "error", () => {});
    const info = t.mock.method(console, "info", () => {});
    const fetch = t.mock.method(globalThis, "fetch", async () =>
      Response.json({
        mode: "DRY_RUN",
        rangeStart,
        rangeEnd,
        writes: 0,
        messages: 0,
      }),
    );
    process.env.REPORT_API_URL = reportEndpoint;

    const result = await submitGlucoseReport(applicationUser.id, submissionId);
    assert.deepEqual(result, { status: "dry-run", rangeStart, rangeEnd });
    assert.equal(fetch.mock.callCount(), 1);
    const [url, init] = fetch.mock.calls[0].arguments;
    assert.equal(String(url), reportEndpoint);
    assert.equal(init?.method, "POST");
    const headers = new Headers(init?.headers);
    assert.equal(headers.get("x-dms-cognito-access-token"), token);
    assert.match(
      headers.get("authorization") ?? "",
      /^AWS4-HMAC-SHA256 .*\/us-east-1\/execute-api\/aws4_request, SignedHeaders=[^,]*x-dms-cognito-access-token,/,
    );
    const body = JSON.parse(String(init?.body));
    assert.deepEqual(Object.keys(body).sort(), ["patientId", "reportId"]);
    assert.equal(body.patientId, patientProfileId);
    assert.equal(body.reportId, submissionId);
    assert.ok(!JSON.stringify(await getSession()).includes(token));
    assert.equal(warn.mock.callCount(), 0);
    assert.equal(error.mock.callCount(), 0);
    assert.equal(info.mock.callCount(), 0);
  });
}

test("glucose reports require a current patient session and a valid origin", async (t) => {
  const fetch = t.mock.method(globalThis, "fetch", async () =>
    Response.error(),
  );
  const submit = () => submitGlucoseReport(applicationUser.id, submissionId);
  assert.equal((await submit()).status, "error");

  for (const [role, path] of dashboardRoutes.slice(1)) {
    tokenRole = role;
    await signIn(authResult(), path);
    assert.equal((await submit()).status, "error");
  }

  useCognitoRole("PATIENT");
  await signIn();
  mockReportAccount();
  requestHeaders.delete("origin");
  assert.equal((await submit()).status, "error");
  requestHeaders.set("origin", "https://example.test");
  disableAccount();
  assert.equal((await submit()).status, "error");
  assert.equal(queryUsers.mock.callCount(), 0);
  assert.equal(fetch.mock.callCount(), 0);
});

test("glucose reports reject another account's form and require an owned profile", async (t) => {
  const fetch = t.mock.method(globalThis, "fetch", async () =>
    Response.error(),
  );
  await signIn();
  mockReportAccount();

  assert.equal(
    (await submitGlucoseReport(otherProviderId, submissionId)).status,
    "error",
  );
  assert.equal(queryUsers.mock.callCount(), 0);
  queryUsers.mock.mockImplementationOnce(async (_query, params) => {
    assert.deepEqual(params, [applicationUser.id]);
    return { rows: [] };
  });
  assert.match(
    JSON.stringify(await submitGlucoseReport(applicationUser.id, submissionId)),
    /patient profile is unavailable/,
  );
  assert.equal(fetch.mock.callCount(), 0);
});

test("glucose reports coalesce concurrent requests and preserve the ID on replay", async (t) => {
  await signIn();
  mockReportAccount();
  mockReportProfile();
  const requestBodies: { patientId: string; reportId: string }[] = [];
  const posted = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  t.after(() => release.resolve());
  const fetch = t.mock.method(
    globalThis,
    "fetch",
    async (...[, init]: Parameters<typeof globalThis.fetch>) => {
      const body = JSON.parse(String(init?.body));
      requestBodies.push(body);
      posted.resolve();
      await release.promise;
      return Response.json(
        { reportId: body.reportId, status: "Processing" },
        { status: 202 },
      );
    },
  );
  process.env.REPORT_API_URL = reportEndpoint;
  const submit = () => submitGlucoseReport(applicationUser.id, submissionId);
  const first = submit();
  // A response before the POST is signaled should fail without hanging.
  assert.equal(
    await Promise.race([
      posted.promise.then(() => "posted"),
      first.then(() => "returned"),
    ]),
    "posted",
  );
  const secondLookup = Promise.withResolvers<void>();
  queryUsers.mock.mockImplementationOnce(async (_query, params) => {
    assert.deepEqual(params, [applicationUser.id]);
    setImmediate(secondLookup.resolve);
    return { rows: [[patientProfileId]] };
  });
  const second = submit();
  assert.equal(
    await Promise.race([
      secondLookup.promise.then(() => "joined"),
      second.then(() => "returned"),
    ]),
    "joined",
  );
  release.resolve();

  assert.deepEqual(await Promise.all([first, second]), [
    { status: "processing", reportId: submissionId },
    { status: "processing", reportId: submissionId },
  ]);
  assert.equal(fetch.mock.callCount(), 1);
  assert.deepEqual(requestBodies, [
    { patientId: patientProfileId, reportId: submissionId },
  ]);
  await submit();
  assert.deepEqual(requestBodies[1], requestBodies[0]);

  const nextId = crypto.randomUUID();
  assert.deepEqual(await submitGlucoseReport(applicationUser.id, nextId), {
    status: "processing",
    reportId: nextId,
  });
  assert.equal(requestBodies[2].reportId, nextId);

  // The same submitted ID in another session still uses that patient's profile.
  findUserByCognitoSub.mock.mockImplementationOnce(async () => ({
    ...applicationUser,
    id: otherProviderId,
  }));
  queryUsers.mock.mockImplementationOnce(async (_query, params) => {
    assert.deepEqual(params, [otherProviderId]);
    return { rows: [[otherProfileId]] };
  });
  assert.equal(
    (await submitGlucoseReport(otherProviderId, submissionId)).status,
    "processing",
  );
  assert.equal(requestBodies[3].patientId, otherProfileId);
  assert.equal(requestBodies[3].reportId, submissionId);
});

test("glucose report API failures stay safe and ambiguous responses retry with the same ID", async (t) => {
  await signIn();
  mockReportAccount();
  mockReportProfile();
  const fetch = t.mock.method(globalThis, "fetch", async () => {
    throw new Error("Synthetic private transport detail");
  });
  const submit = () => submitGlucoseReport(applicationUser.id, submissionId);
  delete process.env.REPORT_API_URL;
  assert.equal((await submit()).status, "error");
  assert.equal(fetch.mock.callCount(), 0);

  process.env.REPORT_API_URL = reportEndpoint;
  for (const response of [
    undefined,
    Response.json(
      { error: "Synthetic private upstream detail" },
      { status: 503 },
    ),
    Response.json(
      { status: "Processing", reportId: otherProfileId },
      { status: 202 },
    ),
  ]) {
    if (response) fetch.mock.mockImplementationOnce(async () => response);
    const result = await submit();
    assert.equal(result.status, "unknown");
    assert.doesNotMatch(JSON.stringify(result), /private|83ad194e/);
  }
  assert.equal(fetch.mock.callCount(), 3);
  const bodies = fetch.mock.calls.map(({ arguments: [, init] }) => init?.body);
  assert.equal(new Set(bodies).size, 1);

  fetch.mock.mockImplementationOnce(
    async () => new Response(null, { status: 403 }),
  );
  assert.equal((await submit()).status, "error");

  const rangeStart = "2026-12-17T17:50:00.000Z";
  const rangeEnd = "2026-12-24T17:50:00.000Z";
  fetch.mock.mockImplementationOnce(async () =>
    Response.json({
      mode: "DRY_RUN",
      rangeStart,
      rangeEnd,
      writes: 0,
      messages: 0,
    }),
  );
  assert.deepEqual(await submit(), { status: "dry-run", rangeStart, rangeEnd });
});

const readyReportId = "660e8400-e29b-81d4-a716-446655440007";
const pendingReportId = "660e8400-e29b-81d4-a716-446655440008";
const failedReportId = "660e8400-e29b-81d4-a716-446655440009";
const readyReportKey = `task2/reports/${patientProfileId}/${readyReportId}.csv`;

function storedReport(
  reportId = readyReportId,
  status = "Ready",
  fields: Record<
    string,
    { S: string } | { N: string } | { BOOL: boolean }
  > = {},
) {
  return {
    patientId: { S: patientProfileId },
    reportId: { S: reportId },
    status: { S: status },
    rangeStart: { S: "2026-12-17T17:50:00.000Z" },
    rangeEnd: { S: "2026-12-24T17:50:00.000Z" },
    createdAt: { S: "2026-12-24T17:50:00.000Z" },
    ...(status === "Ready" && {
      updatedAt: { S: "2026-12-24T17:51:00.000Z" },
      rowCount: { N: "0" },
      fileKey: { S: readyReportKey },
    }),
    ...fields,
  };
}

function requestReportDownload(reportId = readyReportId) {
  return downloadReport(
    new Request(
      `https://example.test/api/reports/${encodeURIComponent(reportId)}/download?patientId=${otherProfileId}&fileKey=profile-photos%2Ffake.webp`,
    ),
    { params: Promise.resolve({ reportId }) },
  );
}

test("My Reports requires an enabled patient for listing and downloading", async (t) => {
  const fetch = t.mock.method(globalThis, "fetch", async () =>
    Response.error(),
  );
  assert.equal((await listMyReports()).status, "unauthenticated");
  const signedOut = await requestReportDownload();
  assert.equal(signedOut.status, 401);
  assert.match(signedOut.headers.get("cache-control") ?? "", /no-store/);
  tokenRole = "DOCTOR";
  await signIn(authResult(), "/doctor/dashboard");
  mockReportAccount();
  assert.equal((await listMyReports()).status, "forbidden");
  assert.equal((await requestReportDownload()).status, 403);
  tokenRole = "PATIENT";
  await signIn();
  disableAccount();
  assert.notEqual((await listMyReports()).status, "listed");
  assert.notEqual((await requestReportDownload()).status, 303);
  assert.equal(queryUsers.mock.callCount(), 0);
  assert.equal(fetch.mock.callCount(), 0);
});

async function reportGateway(
  t: import("node:test").TestContext,
  newlyProvisioned = false,
) {
  const { createReportReadHandler } = await import(
    "../../../../aws/dms-report-read/index.mjs"
  );
  process.env.TASK2_REPORT_READS_ENABLED = "true";
  t.after(() => {
    delete process.env.TASK2_REPORT_READS_ENABLED;
  });
  if (newlyProvisioned) {
    lockUserByCognitoSub.mock.mockImplementationOnce(async () => undefined);
    createProfile.mock.mockImplementationOnce(async (claims) => ({
      ...applicationUser,
      ...claims,
    }));
  }
  await signIn();
  assert.equal(createProfile.mock.callCount(), Number(newlyProvisioned));
  mockReportAccount();
  mockReportProfile();
  const storage = {
    invoke: mock.fn(async ({ Payload }: { Payload: Uint8Array }) => {
      assert.deepEqual(JSON.parse(Buffer.from(Payload).toString("utf8")), {
        operation: "verify-report-ownership.v1",
        subject: sub,
        patientId: patientProfileId,
      });
      return { StatusCode: 200, Payload: Buffer.from("true") };
    }),
    query: mock.fn(async (_input: object): Promise<object> => ({ Items: [] })),
    get: mock.fn(
      async (_input: object): Promise<object> => ({ Item: storedReport() }),
    ),
    head: mock.fn(async (_input: object): Promise<object | null> => ({})),
    sign: mock.fn(async (_input: object) => ({
      url: `https://dms-app-storage.s3.us-east-1.amazonaws.com/${readyReportKey}?X-Amz-Expires=60&X-Amz-Signature=${"0".repeat(64)}&response-cache-control=private%2C+no-store&response-content-disposition=attachment`,
      expiresAt: new Date(Date.now() + 60_000).toISOString(),
    })),
  };
  const gateway = createReportReadHandler(storage, {
    TASK2_API_ENABLED: "true",
    APP_ROLE_ARN: "arn:aws:iam::000000000000:role/Synthetic",
    REPORT_OWNERSHIP_FUNCTION_ARN:
      "arn:aws:lambda:us-east-1:000000000000:function:dms-report-export",
    COGNITO_USER_POOL_ID: config.userPoolId,
    COGNITO_CLIENT_ID: config.clientId,
  });
  const fetch = t.mock.method(
    globalThis,
    "fetch",
    async (...[url, init]: Parameters<typeof globalThis.fetch>) => {
      const target = new URL(String(url));
      const headers = new Headers(init?.headers);
      assert.equal(target.origin, new URL(reportEndpoint).origin);
      assert.match(
        headers.get("authorization") ?? "",
        /\/execute-api\/aws4_request, SignedHeaders=[^,]*x-dms-cognito-access-token/,
      );
      assert.equal(
        headers.get("x-dms-cognito-access-token"),
        getCookie("access").value,
      );
      assert.equal(headers.has("x-dms-assertion"), false);
      assert.equal(init?.cache, "no-store");
      assert.equal(init?.redirect, "manual");
      const result = await gateway({
        routeKey: `POST ${target.pathname}`,
        rawPath: target.pathname,
        headers: Object.fromEntries(headers),
        body: init?.body,
        requestContext: {
          http: { method: "POST" },
          authorizer: {
            iam: {
              userArn: "arn:aws:sts::000000000000:assumed-role/Synthetic/test",
            },
          },
        },
      });
      return new Response(result.body, {
        status: result.statusCode,
        headers: result.headers,
      });
    },
  );
  return { storage, fetch };
}

test("My Reports queries only the session profile and displays all report states", async (t) => {
  const { storage, fetch } = await reportGateway(t);
  t.after(() => {
    assert.equal(fetch.mock.callCount(), 1, "gateway fetch calls");
    assert.equal(storage.invoke.mock.callCount(), 1, "ownership calls");
  });
  storage.query.mock.mockImplementationOnce(async (input) => {
    assert.deepEqual(input, {
      TableName: "dms-report-requests",
      ConsistentRead: true,
      Limit: 20,
      KeyConditionExpression: "patientId = :owner",
      ExpressionAttributeValues: { ":owner": { S: patientProfileId } },
      ExclusiveStartKey: {
        patientId: { S: patientProfileId },
        reportId: { S: failedReportId },
      },
    });
    return {
      Items: [
        storedReport(),
        storedReport(pendingReportId, "Processing"),
        storedReport(failedReportId, "Failed"),
      ],
      LastEvaluatedKey: {
        patientId: { S: patientProfileId },
        reportId: { S: pendingReportId },
      },
    };
  });
  const markup = renderWithAppRouter(
    await MyReports({
      searchParams: Promise.resolve({ after: failedReportId }),
    }),
  );
  for (const status of ["Processing", "Ready", "Failed"])
    assert.match(markup, new RegExp(`>${status}<`));
  for (const text of [
    "Reporting period",
    "Created",
    "Generated",
    "<dd>0</dd>",
    "Refresh reports",
    "Next page",
  ])
    assert.ok(markup.includes(text));
  assert.equal(markup.match(/Download CSV/g)?.length, 1);
  assert.ok(markup.includes(`/api/reports/${readyReportId}/download`));
  assert.doesNotMatch(markup, /task2\/reports\/|X-Amz-Signature/);
  assert.equal(fetch.mock.callCount(), 1);
});

test("My Reports locates the requested download outside the current page", async (t) => {
  const { storage } = await reportGateway(t);
  storage.query.mock.mockImplementationOnce(async () => ({
    Items: [storedReport(failedReportId, "Failed")],
    LastEvaluatedKey: {
      patientId: { S: patientProfileId },
      reportId: { S: failedReportId },
    },
  }));
  const markup = renderWithAppRouter(
    await MyReports({
      searchParams: Promise.resolve({ report: readyReportId }),
    }),
  );
  assert.equal(storage.get.mock.callCount(), 1);
  assert.deepEqual(storage.get.mock.calls[0]?.arguments[0], {
    TableName: "dms-report-requests",
    Key: {
      patientId: { S: patientProfileId },
      reportId: { S: readyReportId },
    },
    ConsistentRead: true,
  });
  assert.ok(markup.includes(`/api/reports/${readyReportId}/download`));
  assert.ok(
    markup.includes(`after=${failedReportId}&amp;report=${readyReportId}`),
  );
  assert.doesNotMatch(markup, /X-Amz-Signature/);

  const download = await requestReportDownload(readyReportId);
  assert.equal(download.status, 303);
  assert.ok(download.headers.get("location")?.includes(readyReportKey));
});

test("My Reports lists reports after first sign-in provisions a patient", async (t) => {
  const { storage } = await reportGateway(t, true);
  storage.query.mock.mockImplementationOnce(async () => ({
    Items: [storedReport()],
  }));
  const result = await listMyReports();
  assert.equal(result.status, "listed");
  if (result.status === "listed")
    assert.deepEqual(
      result.reports.map(({ id }) => id),
      [readyReportId],
    );
  assert.equal(storage.invoke.mock.callCount(), 1);
});

test("My Reports handles empty results and rejects records or cursors from another patient", async (t) => {
  const { storage } = await reportGateway(t);
  const empty = renderWithAppRouter(
    await MyReports({ searchParams: Promise.resolve({}) }),
  );
  assert.match(empty, /You have no glucose reports yet/);
  storage.query.mock.mockImplementationOnce(async () => ({
    Items: [
      storedReport(readyReportId, "Ready", {
        patientId: { S: otherProfileId },
      }),
    ],
  }));
  assert.equal((await listMyReports()).status, "unavailable");
  storage.query.mock.mockImplementationOnce(async () => ({
    Items: [],
    LastEvaluatedKey: {
      patientId: { S: otherProfileId },
      reportId: { S: readyReportId },
    },
  }));
  assert.equal((await listMyReports()).status, "unavailable");
});

test("My Reports downloads only the verified Ready object with a 60-second private redirect", async (t) => {
  const { storage } = await reportGateway(t);
  const result = await requestReportDownload();
  assert.equal(result.status, 303);
  assert.equal(result.headers.get("cache-control"), "private, no-store");
  assert.equal(result.headers.get("referrer-policy"), "no-referrer");
  const url = new URL(result.headers.get("location") ?? "");
  assert.equal(
    url.origin,
    "https://dms-app-storage.s3.us-east-1.amazonaws.com",
  );
  assert.equal(url.pathname, `/${readyReportKey}`);
  assert.equal(url.searchParams.get("X-Amz-Expires"), "60");
  assert.equal(
    url.searchParams.get("response-cache-control"),
    "private, no-store",
  );
  assert.match(
    url.searchParams.get("response-content-disposition") ?? "",
    /^attachment/,
  );
  assert.deepEqual(storage.get.mock.calls[0].arguments[0], {
    TableName: "dms-report-requests",
    ConsistentRead: true,
    Key: { patientId: { S: patientProfileId }, reportId: { S: readyReportId } },
  });
  assert.deepEqual(storage.head.mock.calls[0].arguments[0], {
    Bucket: "dms-app-storage",
    Key: readyReportKey,
  });
});

test("My Reports refuses malformed, non-Ready, cross-patient and unrelated report downloads", async (t) => {
  const { storage, fetch } = await reportGateway(t);
  assert.equal(
    (await requestReportDownload("../profile-photos/demo.webp")).status,
    404,
  );
  assert.equal(fetch.mock.callCount(), 0);
  for (const Item of [
    undefined,
    storedReport(readyReportId, "Processing"),
    storedReport(readyReportId, "Failed"),
    storedReport(readyReportId, "Ready", { demo: { BOOL: true } }),
    storedReport(pendingReportId),
    storedReport(readyReportId, "Ready", { patientId: { S: otherProfileId } }),
    ...[
      "profile-photos/fake.webp",
      `task2/reports/${otherProfileId}/${readyReportId}.csv`,
      `task2/reports/${patientProfileId}/../${readyReportId}.csv`,
      `${readyReportKey}?extra=1`,
    ].map((fileKey) =>
      storedReport(readyReportId, "Ready", { fileKey: { S: fileKey } }),
    ),
  ]) {
    storage.get.mock.mockImplementationOnce(async () => ({ Item }));
    const response = await requestReportDownload();
    assert.equal(response.status, 404);
    assert.equal(response.headers.get("location"), null);
    assert.equal(response.headers.get("cache-control"), "private, no-store");
  }
  assert.equal(storage.head.mock.callCount(), 0);
  assert.equal(storage.sign.mock.callCount(), 0);
});

test("My Reports refuses to redirect to an expired presigned URL", async (t) => {
  const { storage } = await reportGateway(t);
  storage.sign.mock.mockImplementationOnce(async () => ({
    url: `https://dms-app-storage.s3.us-east-1.amazonaws.com/${readyReportKey}?X-Amz-Expires=60&X-Amz-Signature=${"0".repeat(64)}`,
    expiresAt: new Date(Date.now() - 1_000).toISOString(),
  }));
  const response = await requestReportDownload();
  assert.equal(storage.sign.mock.callCount(), 1);
  assert.equal(response.status, 404);
  assert.equal(response.headers.get("location"), null);
  assert.doesNotMatch(await response.text(), /X-Amz-|task2\/reports/);
});

test("My Reports fails closed on DynamoDB denial, S3 denial and missing objects", async (t) => {
  const { storage } = await reportGateway(t);
  const fail = async () => {
    throw new Error("Synthetic sensitive AWS detail");
  };
  storage.query.mock.mockImplementationOnce(fail);
  storage.get.mock.mockImplementationOnce(fail);
  assert.equal((await listMyReports()).status, "unavailable");
  const rejected = await requestReportDownload();
  assert.equal(rejected.status, 503);
  assert.doesNotMatch(await rejected.text(), /sensitive/);
  storage.head.mock.mockImplementationOnce(async () => null);
  assert.equal((await requestReportDownload()).status, 404);
  storage.head.mock.mockImplementationOnce(fail);
  assert.equal((await requestReportDownload()).status, 503);
  assert.equal(storage.sign.mock.callCount(), 0);
});

const ownedGlucoseId = "6af52cdd-f41c-4d1f-8b15-1c54b34309c3";
const otherGlucoseId = "506ae5f4-0e88-45b4-9f6d-9d34a199714f";
const absentGlucoseId = "1cf0fb4b-4307-42cf-8f3b-a67be0538e6d";
const scopedGlucoseUpdate =
  'update "glucose_readings" set "glucose_mg_dl" = $1, "context" = $2, "notes" = $3 where ("glucose_readings"."id" = $4 and "glucose_readings"."patient_id" in (select "id" from "patient_profiles" where "patient_profiles"."user_id" = $5)) returning "id"';

test("the glucose edit form shows the saved fields and a read-only measurement time", () => {
  const markup = renderWithAppRouter(
    createElement(GlucoseForm, {
      edit: {
        id: ownedGlucoseId,
        initialDraft: glucoseInput,
        measurementTime: createElement(
          "time",
          { dateTime: "2026-12-16T08:00:00.000Z" },
          "Dec 16, 2026, 1:45:00 PM GMT+5:45",
        ),
        onCancel() {},
        onSaved() {},
      },
    }),
  );

  assert.match(markup, /value="123\.45"/);
  assert.match(markup, /After a meal/);
  assert.match(markup, /Synthetic note<\/textarea>/);
  assert.match(markup, /<time[^>]*>Dec 16, 2026, 1:45:00 PM GMT\+5:45<\/time>/);
  assert.doesNotMatch(markup, /name="measuredAt"/);
  assert.match(markup, /<button[^>]*type="submit"[^>]*>Save changes<\/button>/);
  assert.match(markup, /<button[^>]*type="button"[^>]*>Cancel<\/button>/);
});

test("a glucose correction updates the owned row only, clears notes, and preserves history order and measurement time", async () => {
  await signIn();
  const measuredAt = "2026-12-16T08:00:00.000Z";
  const newer = [
    absentGlucoseId,
    "140.00",
    "RANDOM",
    "2026-12-16T09:00:00.000Z",
    null,
  ];
  let reading: [string, string, string, string, string | null] = [
    ownedGlucoseId,
    "123.45",
    "AFTER_MEAL",
    measuredAt,
    "Old note",
  ];
  const correction = {
    glucoseMgDl: "124.56",
    context: "BEFORE_MEAL",
    notes: "",
  };

  queryUsers.mock.mockImplementation(async ({ text }, params) => {
    if (text.startsWith("update")) {
      assert.equal(text, scopedGlucoseUpdate);
      assert.deepEqual(params, [
        "124.56",
        "BEFORE_MEAL",
        null,
        ownedGlucoseId,
        applicationUser.id,
      ]);
      assert.equal(refresh.mock.callCount(), 0);
      reading = [ownedGlucoseId, "124.56", "BEFORE_MEAL", measuredAt, null];
      return { rows: [[ownedGlucoseId]] };
    }
    if (text.startsWith('select "id" from "patient_profiles"')) {
      assert.deepEqual(params, [applicationUser.id]);
      return { rows: [[patientProfileId]] };
    }
    assert.match(
      text,
      /order by "glucose_readings"\."measured_at" desc, "glucose_readings"\."id" desc limit \$3$/,
    );
    assert.deepEqual(params, [patientProfileId, applicationUser.id, 20]);
    return { rows: [newer, reading] };
  });

  const before = await renderDashboardLayout(
    await PatientGlucosePage(),
    "/patient/glucose",
  );
  assert.match(before, /Old note/);
  assert.equal(before.match(/>Edit<\/button>/g)?.length, 2);
  assert.deepEqual(
    await submitGlucoseCorrection(ownedGlucoseId, idle, correction),
    { status: "saved" },
  );
  assert.equal(refresh.mock.callCount(), 1);

  for (let load = 0; load < 2; load++) {
    const after = await renderDashboardLayout(
      await PatientGlucosePage(),
      "/patient/glucose",
    );
    assert.match(after, /140\.00 mg\/dL[\s\S]*124\.56 mg\/dL/);
    assert.match(after, /Before a meal/);
    assert.match(after, /dateTime="2026-12-16T08:00:00\.000Z"/i);
    assert.doesNotMatch(after, /Old note|123\.45 mg\/dL/);
    assert.equal(after.match(/>Edit<\/button>/g)?.length, 2);
  }
  const statements = queryUsers.mock.calls.map(
    ({ arguments: [query] }) => query.text,
  );
  assert.equal(
    statements.filter((text) => text.startsWith("update")).length,
    1,
  );
  assert.ok(statements.every((text) => !text.startsWith("insert")));
});

test("glucose corrections perform no write for invalid precision, invalid IDs, or protected fields", async () => {
  await signIn();
  const invalidPrecision = await submitGlucoseCorrection(ownedGlucoseId, idle, {
    ...glucoseInput,
    glucoseMgDl: "123.456",
  });
  assert.equal(invalidPrecision.status, "error");
  assert.ok(invalidPrecision.fieldErrors?.glucoseMgDl?.length);
  assert.equal(
    (await submitGlucoseCorrection("invalid-id", idle, glucoseInput)).status,
    "error",
  );
  assert.equal(
    (
      await submitGlucoseCorrection(ownedGlucoseId, idle, {
        ...glucoseInput,
        measuredAt: "2026-12-16T08:00:00.000Z",
      })
    ).status,
    "error",
  );
  assert.equal(queryUsers.mock.callCount(), 0);
  assert.equal(refresh.mock.callCount(), 0);
});

test("glucose corrections deny signed-out, non-patient and missing-origin requests", async () => {
  assert.equal(
    (await submitGlucoseCorrection(ownedGlucoseId, idle, glucoseInput)).status,
    "error",
  );
  useCognitoRole("DOCTOR");
  await signIn(authResult(), "/doctor/dashboard");
  assert.equal(
    (await submitGlucoseCorrection(ownedGlucoseId, idle, glucoseInput)).status,
    "error",
  );
  useCognitoRole("PATIENT");
  await signIn();
  requestHeaders.delete("origin");
  assert.equal(
    (await submitGlucoseCorrection(ownedGlucoseId, idle, glucoseInput)).status,
    "error",
  );
  assert.equal(queryUsers.mock.callCount(), 0);
  assert.equal(refresh.mock.callCount(), 0);
});

test("glucose corrections give the same result for missing and other patients' readings", async () => {
  await signIn();
  const storedOwners = new Map([[otherGlucoseId, otherProviderId]]);
  for (const readingId of [absentGlucoseId, otherGlucoseId]) {
    queryUsers.mock.mockImplementationOnce(async ({ text }, params) => {
      assert.equal(text, scopedGlucoseUpdate);
      assert.deepEqual(params, [
        "123.45",
        "AFTER_MEAL",
        "Synthetic note",
        readingId,
        applicationUser.id,
      ]);
      return {
        rows: storedOwners.get(readingId) === params[4] ? [[readingId]] : [],
      };
    });
    assert.deepEqual(
      await submitGlucoseCorrection(readingId, idle, glucoseInput),
      {
        status: "error",
        message:
          "This reading is unavailable. Reload this page to see your recent readings.",
      },
    );
  }
  assert.equal(queryUsers.mock.callCount(), 2);
  assert.equal(refresh.mock.callCount(), 0);
});

test("the glucose delete confirmation describes the selected reading and Cancel is a non-submitting dialog close", () => {
  const reading = {
    id: ownedGlucoseId,
    glucoseMgDl: "123.45",
    context: "AFTER_MEAL",
    notes: "Private synthetic note",
    measuredAt: "2026-12-16T08:00:00.000Z",
  } as const;
  const onConfirm = mock.fn();
  for (const pending of [false, true]) {
    const markup = renderWithAppRouter(
      createElement(
        AlertDialog,
        { open: true },
        createElement(GlucoseDeletePrompt, {
          reading,
          pending,
          error: null,
          cancelRef: { current: null },
          onConfirm,
        }),
      ),
    );
    assert.match(markup, /Delete this glucose reading\?/);
    assert.match(markup, /123\.45 mg\/dL.*After a meal/);
    assert.match(markup, /dateTime="2026-12-16T08:00:00\.000Z"/);
    assert.match(markup, /Deletion is permanent/);
    assert.doesNotMatch(markup, /<form\b|Private synthetic note/);
    const cancel = markup.match(/<button[^>]*>Cancel<\/button>/)?.[0];
    assert.ok(cancel);
    assert.match(cancel, /type="button"/);
    assert.match(cancel, /data-slot="alert-dialog-cancel"/);
    const confirm = markup.match(
      /<button[^>]*>(?:Delete reading|Deleting[^<]*)<\/button>/,
    )?.[0];
    assert.ok(confirm);
    assert.equal(/\bdisabled=""/.test(cancel), pending);
    assert.equal(/\bdisabled=""/.test(confirm), pending);
  }
  assert.equal(onConfirm.mock.callCount(), 0);
});

test("glucose deletion rejects malformed IDs, denied access, and missing origins without querying PostgreSQL", async () => {
  assert.equal((await submitGlucoseDeletion(ownedGlucoseId)).status, "error");
  useCognitoRole("DOCTOR");
  await signIn(authResult(), "/doctor/dashboard");
  assert.equal((await submitGlucoseDeletion(ownedGlucoseId)).status, "error");
  useCognitoRole("PATIENT");
  await signIn();
  assert.equal((await submitGlucoseDeletion("invalid-id")).status, "error");
  requestHeaders.delete("origin");
  assert.equal((await submitGlucoseDeletion(ownedGlucoseId)).status, "error");
  assert.equal(queryUsers.mock.callCount(), 0);
  assert.equal(refresh.mock.callCount(), 0);
});

test("glucose deletion targets one owned reading, rejects retries and unowned IDs, and refreshes history", async () => {
  await signIn();
  const scopedDelete =
    'delete from "glucose_readings" where ("glucose_readings"."id" = $1 and "glucose_readings"."patient_id" in (select "id" from "patient_profiles" where "patient_profiles"."user_id" = $2)) returning "id"';
  const unavailable = {
    status: "error",
    message:
      "This reading is unavailable. Reload this page to see your recent readings.",
  };
  const storedReadings = new Map([
    [ownedGlucoseId, { owner: applicationUser.id, value: "123.45" }],
    [absentGlucoseId, { owner: applicationUser.id, value: "140.00" }],
    [otherGlucoseId, { owner: otherProviderId, value: "150.00" }],
  ]);
  const deleteAttempts: unknown[] = [];

  queryUsers.mock.mockImplementation(async ({ text }, params) => {
    if (text.startsWith("delete")) {
      assert.equal(text, scopedDelete);
      const [id, userId] = params;
      assert.equal(userId, applicationUser.id);
      assert.ok(typeof id === "string");
      deleteAttempts.push(id);
      if (storedReadings.get(id)?.owner !== userId) return { rows: [] };
      storedReadings.delete(id);
      return { rows: [[id]] };
    }
    if (text.startsWith('select "id" from "patient_profiles"')) {
      assert.deepEqual(params, [applicationUser.id]);
      return { rows: [[patientProfileId]] };
    }
    assert.match(text, /from "glucose_readings".*limit \$3$/);
    assert.deepEqual(params, [patientProfileId, applicationUser.id, 20]);
    return {
      rows: [...storedReadings]
        .filter(([, { owner }]) => owner === applicationUser.id)
        .map(([id, { value }]) => [
          id,
          value,
          "AFTER_MEAL",
          "2026-12-16T08:00:00.000Z",
          null,
        ]),
    };
  });

  const renderHistory = async () =>
    renderWithAppRouter(await GlucoseHistory({ userId: applicationUser.id }));
  const initialHistory = await renderHistory();
  assert.match(initialHistory, /123\.45 mg\/dL/);
  assert.equal(initialHistory.match(/>Delete<\/button>/g)?.length, 2);
  assert.deepEqual(deleteAttempts, []);

  assert.deepEqual(await submitGlucoseDeletion(otherGlucoseId), unavailable);
  assert.equal(refresh.mock.callCount(), 0);
  assert.deepEqual(await submitGlucoseDeletion(ownedGlucoseId), {
    status: "deleted",
  });
  assert.equal(refresh.mock.callCount(), 1);
  assert.deepEqual(await submitGlucoseDeletion(ownedGlucoseId), unavailable);
  assert.equal(refresh.mock.callCount(), 1);
  const remainingHistory = await renderHistory();
  assert.match(remainingHistory, /140\.00 mg\/dL/);
  assert.doesNotMatch(remainingHistory, /123\.45 mg\/dL|150\.00 mg\/dL/);
  assert.deepEqual(deleteAttempts, [
    otherGlucoseId,
    ownedGlucoseId,
    ownedGlucoseId,
  ]);
  assert.ok(storedReadings.has(otherGlucoseId));

  assert.deepEqual(await submitGlucoseDeletion(absentGlucoseId), {
    status: "deleted",
  });
  assert.equal(refresh.mock.callCount(), 2);
  assert.match(await renderHistory(), /no glucose readings yet/);
});

const mealNowInput = {
  foodName: "Rice, lentils, and cucumber salad",
  mealType: "LUNCH",
};
const mealProfileLookup =
  'select "id" from "patient_profiles" where "patient_profiles"."user_id" = $1';
const newMealId = "3b7f6e50-a022-4aeb-80d1-ac5fd0174f6d";
const legacyMealId = "8329fd4b-f1bf-401a-924e-bfb05173a60c";

test("log meal now rejects blank or overlong descriptions, invalid meal types, and client-supplied storage fields", async () => {
  await signIn();
  for (const foodName of ["", " \t\n ", "x".repeat(256)]) {
    const result = await submitMeal(idle, { ...mealNowInput, foodName });
    assert.equal(result.status, "error");
    assert.ok(result.fieldErrors?.foodName?.length);
  }
  const invalidType = await submitMeal(idle, {
    ...mealNowInput,
    mealType: "BRUNCH",
  });
  assert.equal(invalidType.status, "error");
  assert.ok(invalidType.fieldErrors?.mealType?.length);
  for (const field of [
    { patientId: otherProfileId },
    { userId: otherProviderId },
    { consumedAt: "2026-12-16T08:00" },
  ]) {
    assert.equal(
      (await submitMeal(idle, { ...mealNowInput, ...field })).status,
      "error",
    );
  }
  for (const field of [
    { calories: "-1" },
    { carbohydratesG: "1e2" },
    { proteinG: "0.001" },
    { fatG: "1000000" },
  ]) {
    const result = await submitMeal(idle, { ...mealNowInput, ...field });
    assert.equal(result.status, "error");
    assert.ok(
      result.fieldErrors?.[Object.keys(field)[0] as "calories"]?.length,
    );
  }
  assert.equal(queryUsers.mock.callCount(), 0);
  assert.equal(refresh.mock.callCount(), 0);
});

test("log meal now saves optional nutrition and stores blank values as null", async () => {
  await signIn();
  queryUsers.mock.mockImplementation(async ({ text }, params) => {
    if (text.endsWith("for update")) return { rows: [[patientProfileId]] };
    if (text.startsWith("insert")) {
      assert.deepEqual(params, [
        patientProfileId,
        "LUNCH",
        mealNowInput.foodName,
        "450",
        "62.5",
        null,
        "0",
        null,
      ]);
      return { rows: [[newMealId]] };
    }
    return { rows: [] };
  });
  assert.deepEqual(
    await submitMeal(idle, {
      ...mealNowInput,
      calories: " 450 ",
      carbohydratesG: "62.5",
      proteinG: "",
      fatG: "0",
    }),
    { status: "saved" },
  );
});

test("log meal now denies signed-out, non-patient and missing-origin requests", async () => {
  await assert.rejects(PatientMealsPage(), redirectTo("/login"));
  assert.equal((await submitMeal(idle, mealNowInput)).status, "error");

  useCognitoRole("NUTRITIONIST");
  await signIn(authResult(), "/nutritionist/dashboard");
  const deniedPage = renderWithAppRouter(await PatientMealsPage());
  assert.match(deniedPage, /Access denied/);
  assert.match(deniedPage, /data-destination="\/nutritionist\/dashboard"/);
  assert.equal((await submitMeal(idle, mealNowInput)).status, "error");

  useCognitoRole("PATIENT");
  await signIn();
  requestHeaders.delete("origin");
  assert.equal((await submitMeal(idle, mealNowInput)).status, "error");
  assert.equal(queryUsers.mock.callCount(), 0);
  assert.equal(refresh.mock.callCount(), 0);
});

test("log meal now reports a missing patient profile without inserting", async () => {
  await signIn();
  queryUsers.mock.mockImplementation(async () => ({ rows: [] }));
  const result = await submitMeal(idle, mealNowInput);
  assert.equal(result.status, "error");
  assert.match(result.message, /patient profile is missing/);
  assert.deepEqual(
    queryUsers.mock.calls.map(({ arguments: [query] }) => query.text),
    ["begin", `${mealProfileLookup} for update`, "commit"],
  );
  assert.deepEqual(queryUsers.mock.calls[1]?.arguments[1], [
    applicationUser.id,
  ]);
  assert.equal(refresh.mock.callCount(), 0);
});

test("log meal now accepts a trimmed 255-character description and optional portion notes", async () => {
  await signIn();
  const description = "🍎".repeat(255);
  queryUsers.mock.mockImplementation(async ({ text }, params) => {
    if (text.endsWith("for update")) return { rows: [[patientProfileId]] };
    if (text.startsWith("insert")) {
      assert.deepEqual(params, [
        patientProfileId,
        "LUNCH",
        description,
        null,
        null,
        null,
        null,
        "One bowl",
      ]);
      return { rows: [[newMealId]] };
    }
    return { rows: [] };
  });
  assert.deepEqual(
    await submitMeal(idle, {
      foodName: `  ${description}  `,
      mealType: "LUNCH",
      notes: "  One bowl  ",
    }),
    { status: "saved" },
  );
});

test("log meal now uses the owned profile, server time and null nutrition and shows new and existing entries after reload", async () => {
  await signIn();
  const consumedAt = "2026-12-16T08:00:00.000Z";
  let committed = false;
  queryUsers.mock.mockImplementation(async ({ text }, params) => {
    if (text === "begin") return { rows: [] };
    if (text === `${mealProfileLookup} for update`) {
      assert.deepEqual(params, [applicationUser.id]);
      return { rows: [[patientProfileId]] };
    }
    if (text.startsWith("insert")) {
      assert.match(
        text,
        /^insert into "meal_logs" .*"calories", "carbohydrates_g", "protein_g", "fat_g", "consumed_at", "notes".* values \(default, \$1, \$2, \$3, \$4, \$5, \$6, \$7, clock_timestamp\(\), \$8, default, default\) returning "id"$/,
      );
      assert.deepEqual(params, [
        patientProfileId,
        "LUNCH",
        mealNowInput.foodName,
        null,
        null,
        null,
        null,
        null,
      ]);
      assert.equal(refresh.mock.callCount(), 0);
      return { rows: [[newMealId]] };
    }
    if (text === "commit") {
      assert.equal(refresh.mock.callCount(), 0);
      committed = true;
      return { rows: [] };
    }
    if (text === mealProfileLookup) {
      assert.deepEqual(params, [applicationUser.id]);
      return { rows: [[patientProfileId]] };
    }
    assert.match(
      text,
      /from "meal_logs" where "meal_logs"\."patient_id" in \(select "id" from "patient_profiles" where \("patient_profiles"\."id" = \$1 and "patient_profiles"\."user_id" = \$2\)\)/,
    );
    assert.match(
      text,
      /order by "meal_logs"\."consumed_at" desc, "meal_logs"\."id" desc limit \$3$/,
    );
    assert.deepEqual(params, [patientProfileId, applicationUser.id, 20]);
    return {
      rows: [
        ...(committed
          ? [
              [
                newMealId,
                "LUNCH",
                mealNowInput.foodName,
                consumedAt,
                null,
                null,
                null,
                null,
                null,
              ],
            ]
          : []),
        [
          legacyMealId,
          "BREAKFAST",
          "Oats with fruit",
          "2026-12-16T07:00:00.000Z",
          "350.00",
          "50.00",
          "15.00",
          "10.00",
          "One bowl",
        ],
      ],
    };
  });

  assert.deepEqual(
    await submitMeal(idle, {
      ...mealNowInput,
      foodName: ` ${mealNowInput.foodName} `,
    }),
    { status: "saved" },
  );
  assert.ok(committed);
  assert.equal(refresh.mock.callCount(), 1);
  for (const timezone of ["Asia/Kathmandu", "Invalid/Timezone"]) {
    findUserByCognitoSub.mock.mockImplementation(async () => ({
      ...applicationUser,
      timezone,
    }));
    const markup = await renderDashboardLayout(
      await PatientMealsPage(),
      "/patient/meals",
    );
    assert.match(markup, /Log now/);
    assert.match(markup, /current time as the consumption time/);
    assert.doesNotMatch(markup, /Enter date, time and nutrition/);
    assert.match(
      markup,
      /Rice, lentils, and cucumber salad[\s\S]*Lunch[\s\S]*Oats with fruit/,
    );
    assert.match(markup, /dateTime="2026-12-16T08:00:00\.000Z"/);
    assert.doesNotMatch(markup, /1:45:00 PM|8:00:00 AM UTC/);
    assert.match(markup, /One bowl/);
    assert.doesNotMatch(markup, /name="(?:consumedAt|patientId)"/);
    assert.match(markup, /name="calories"/);
  }
});

test("meal history distinguishes empty and failed reads", async () => {
  await signIn();
  // The header's notification preview runs first; target the meal read.
  queryUsers.mock.mockImplementationOnce(
    async () => ({ rows: [] }),
    queryUsers.mock.callCount() + 1,
  );
  const renderMeals = async () =>
    renderDashboardLayout(await PatientMealsPage(), "/patient/meals");
  assert.match(await renderMeals(), /no meals logged yet/);
  const failed = await renderMeals();
  assert.match(failed, /Recent meals couldn(?:'|&#x27;)t be loaded/);
  assert.doesNotMatch(failed, /no meals logged yet|Unexpected query/);
});

const unownedMealId = "2065cc5f-1ad0-49c7-aef1-ad6086b85923";
const missingMealId = "18bf07b0-1c67-4ec7-bef4-4df9f6120066";
const scopedMealUpdate =
  'update "meal_logs" set "meal_type" = $1, "food_name" = $2, "notes" = $3 where ("meal_logs"."id" = $4 and "meal_logs"."patient_id" in (select "id" from "patient_profiles" where "patient_profiles"."user_id" = $5)) returning "id"';
const scopedMealDelete =
  'delete from "meal_logs" where ("meal_logs"."id" = $1 and "meal_logs"."patient_id" in (select "id" from "patient_profiles" where "patient_profiles"."user_id" = $2)) returning "id"';
const unavailableMeal = {
  status: "error",
  message:
    "This meal is unavailable. Reload this page to see your recent meals.",
};
const mealTimezone = "Asia/Kathmandu";
const legacyMeal = {
  id: legacyMealId,
  foodName: "Oats with fruit",
  mealType: "BREAKFAST",
  consumedAt: "2026-12-16T07:00:00.000Z",
  calories: "350.00",
  carbohydratesG: "50.00",
  proteinG: "15.00",
  fatG: "10.00",
  notes: "One bowl",
} as const;

test("meal edit and delete render the saved details, local time and non-submitting Cancel controls", () => {
  const localTime = patientDateTimeFormat(mealTimezone).format(
    new Date(legacyMeal.consumedAt),
  );
  assert.match(localTime, /12:45:00 PM GMT\+5:45/);
  const meal = legacyMeal;
  const markup = renderWithAppRouter(
    createElement(MealForm, {
      edit: {
        id: meal.id,
        initialDraft: {
          foodName: meal.foodName,
          mealType: meal.mealType,
          notes: meal.notes,
          calories: "350",
          carbohydratesG: "50",
          proteinG: "15",
          fatG: "10",
        },
        consumptionTime: createElement(
          "time",
          { dateTime: meal.consumedAt },
          localTime,
        ),
        onCancel: mock.fn(),
        onSaved: mock.fn(),
      },
    }),
  );
  assert.match(markup, /value="Oats with fruit"/);
  assert.match(markup, /Breakfast/);
  assert.match(markup, /<textarea[^>]*>One bowl<\/textarea>/);
  assert.match(
    markup,
    /<time dateTime="2026-12-16T07:00:00\.000Z">.*12:45:00 PM/,
  );
  assert.doesNotMatch(markup, /name="(?:consumedAt|patientId)"/);
  assert.match(
    markup,
    /name="calories"[^>]*value="350"|value="350"[^>]*name="calories"/,
  );
  assert.match(markup, /Nutrition \(optional\)/);
  assert.match(markup, /<button[^>]*type="button"[^>]*>Cancel<\/button>/);

  const onConfirm = mock.fn();
  for (const pending of [false, true]) {
    const dialog = renderWithAppRouter(
      createElement(
        AlertDialog,
        { open: true },
        createElement(MealDeletePrompt, {
          meal,
          pending,
          error: null,
          cancelRef: { current: null },
          onConfirm,
        }),
      ),
    );
    assert.match(dialog, /Delete this meal\?/);
    assert.match(
      dialog,
      /Oats with fruit[\s\S]*Breakfast[\s\S]*dateTime="2026-12-16T07:00:00\.000Z"/,
    );
    assert.match(dialog, /Deletion is permanent/);
    assert.doesNotMatch(dialog, /<form\b|One bowl/);
    const cancel = dialog.match(/<button[^>]*>Cancel<\/button>/)?.[0];
    const confirm = dialog.match(
      /<button[^>]*>(?:Delete meal|Deleting[^<]*)<\/button>/,
    )?.[0];
    assert.ok(cancel);
    assert.ok(confirm);
    assert.match(cancel, /data-slot="alert-dialog-cancel"/);
    assert.match(cancel, /type="button"/);
    assert.equal(/\bdisabled=""/.test(cancel), pending);
    assert.equal(/\bdisabled=""/.test(confirm), pending);
  }
  assert.equal(onConfirm.mock.callCount(), 0);
  assert.equal(queryUsers.mock.callCount(), 0);
});

test("meal changes reject malformed IDs, invalid edits and protected fields without writes", async () => {
  await signIn();
  for (const foodName of [" \t ", "x".repeat(256), "Rice\0"]) {
    const result = await submitMealCorrection(legacyMealId, idle, {
      ...mealNowInput,
      foodName,
    });
    assert.equal(result.status, "error");
    assert.ok(result.fieldErrors?.foodName?.length);
  }
  const invalidType = await submitMealCorrection(legacyMealId, idle, {
    ...mealNowInput,
    mealType: "BRUNCH",
  });
  assert.equal(invalidType.status, "error");
  assert.ok(invalidType.fieldErrors?.mealType?.length);
  for (const field of [
    { userId: otherProviderId },
    { patientId: otherProfileId },
    { consumedAt: legacyMeal.consumedAt },
    { calories: "-5" },
  ]) {
    assert.equal(
      (
        await submitMealCorrection(legacyMealId, idle, {
          ...mealNowInput,
          ...field,
        })
      ).status,
      "error",
    );
  }
  assert.deepEqual(
    await submitMealCorrection("invalid-id", idle, mealNowInput),
    unavailableMeal,
  );
  assert.deepEqual(await submitMealDeletion("invalid-id"), unavailableMeal);
  assert.equal(queryUsers.mock.callCount(), 0);
  assert.equal(refresh.mock.callCount(), 0);
});

test("meal changes deny signed-out, non-patient and missing-origin requests", async () => {
  async function assertDenied() {
    assert.equal(
      (await submitMealCorrection(legacyMealId, idle, mealNowInput)).status,
      "error",
    );
    assert.equal((await submitMealDeletion(legacyMealId)).status, "error");
  }
  await assertDenied();
  useCognitoRole("NUTRITIONIST");
  await signIn(authResult(), "/nutritionist/dashboard");
  await assertDenied();
  useCognitoRole("PATIENT");
  await signIn();
  requestHeaders.delete("origin");
  await assertDenied();
  assert.equal(queryUsers.mock.callCount(), 0);
  assert.equal(refresh.mock.callCount(), 0);
});

test("owned meal correction preserves nutrition, time and list position, and deletion affects only the selected row", async () => {
  await signIn();
  type StoredMeal = {
    id: string;
    foodName: string;
    mealType: string;
    consumedAt: string;
    calories: string | null;
    carbohydratesG: string | null;
    proteinG: string | null;
    fatG: string | null;
    notes: string | null;
    owner: string;
  };
  const newerMeal = {
    ...legacyMeal,
    id: newMealId,
    foodName: "Vegetable sandwich",
    consumedAt: "2026-12-16T08:00:00.000Z",
    owner: applicationUser.id,
  };
  const otherMeal = {
    ...legacyMeal,
    id: unownedMealId,
    foodName: "Other patient's meal",
    owner: otherProviderId,
  };
  const stored = new Map<string, StoredMeal>([
    [newMealId, { ...newerMeal }],
    [legacyMealId, { ...legacyMeal, owner: applicationUser.id }],
    [unownedMealId, { ...otherMeal }],
  ]);

  queryUsers.mock.mockImplementation(async ({ text }, params) => {
    if (text.startsWith("update")) {
      assert.equal(text, scopedMealUpdate);
      const [mealType, foodName, notes, id, owner] = params;
      assert.deepEqual(
        [foodName, mealType, notes, owner],
        ["Oats with banana", "SNACK", null, applicationUser.id],
      );
      assert.ok(typeof id === "string");
      const meal = stored.get(id);
      if (!meal || meal.owner !== owner) return { rows: [] };
      Object.assign(meal, { foodName, mealType, notes });
      return { rows: [[id]] };
    }
    if (text.startsWith("delete")) {
      assert.equal(text, scopedMealDelete);
      const [id, owner] = params;
      assert.equal(owner, applicationUser.id);
      assert.ok(typeof id === "string");
      if (stored.get(id)?.owner !== owner) return { rows: [] };
      stored.delete(id);
      return { rows: [[id]] };
    }
    if (text === mealProfileLookup) {
      assert.deepEqual(params, [applicationUser.id]);
      return { rows: [[patientProfileId]] };
    }
    assert.match(
      text,
      /from "meal_logs" where "meal_logs"\."patient_id" in \(select "id" from "patient_profiles" where \("patient_profiles"\."id" = \$1 and "patient_profiles"\."user_id" = \$2\)\)/,
    );
    assert.match(
      text,
      /order by "meal_logs"\."consumed_at" desc, "meal_logs"\."id" desc limit \$3$/,
    );
    assert.deepEqual(params, [patientProfileId, applicationUser.id, 20]);
    return {
      rows: [...stored.values()]
        .filter((meal) => meal.owner === params[1])
        .sort((a, b) => b.consumedAt.localeCompare(a.consumedAt))
        .slice(0, 20)
        .map(
          ({
            id,
            mealType,
            foodName,
            consumedAt,
            calories,
            carbohydratesG,
            proteinG,
            fatG,
            notes,
          }) => [
            id,
            mealType,
            foodName,
            consumedAt,
            calories,
            carbohydratesG,
            proteinG,
            fatG,
            notes,
          ],
        ),
    };
  });

  const before = await readRecentMeals(applicationUser.id);
  const correction = {
    foodName: " Oats with banana ",
    mealType: "SNACK",
    notes: " ",
  };
  for (const id of [missingMealId, unownedMealId]) {
    assert.deepEqual(
      await submitMealCorrection(id, idle, correction),
      unavailableMeal,
    );
    assert.deepEqual(await submitMealDeletion(id), unavailableMeal);
  }
  assert.equal(refresh.mock.callCount(), 0);
  assert.deepEqual(await submitMealCorrection(legacyMealId, idle, correction), {
    status: "saved",
  });
  assert.equal(refresh.mock.callCount(), 1);
  assert.deepEqual(await readRecentMeals(applicationUser.id), [
    before[0],
    {
      ...before[1],
      foodName: "Oats with banana",
      mealType: "SNACK",
      notes: null,
    },
  ]);
  const renderHistory = async () =>
    renderWithAppRouter(await MealHistory({ userId: applicationUser.id }));
  const corrected = await renderHistory();
  assert.match(
    corrected,
    /Vegetable sandwich[\s\S]*Oats with banana[\s\S]*Snack[\s\S]*dateTime="2026-12-16T07:00:00\.000Z"/,
  );
  assert.equal(corrected.match(/>Edit<\/button>/g)?.length, 2);
  assert.equal(corrected.match(/>Delete<\/button>/g)?.length, 2);

  assert.deepEqual(await submitMealDeletion(legacyMealId), {
    status: "deleted",
  });
  assert.deepEqual(await submitMealDeletion(legacyMealId), unavailableMeal);
  assert.equal(refresh.mock.callCount(), 2);
  const remaining = await renderHistory();
  assert.match(remaining, /Vegetable sandwich/);
  assert.doesNotMatch(remaining, /Oats with banana|Other patient/);
  assert.deepEqual(stored.get(newMealId), newerMeal);
  assert.deepEqual(stored.get(unownedMealId), otherMeal);

  assert.deepEqual(await submitMealDeletion(newMealId), { status: "deleted" });
  assert.equal(refresh.mock.callCount(), 3);
  assert.match(await renderHistory(), /You have no meals logged yet/);
});

const exerciseInput = {
  activityName: "Evening walk",
  durationMinutes: "35",
  intensity: "MODERATE",
};
const exerciseProfileLookup =
  'select "id" from "patient_profiles" where "patient_profiles"."user_id" = $1';

async function renderExercise() {
  return renderDashboardLayout(
    await PatientExercisePage(),
    "/patient/exercise",
  );
}

test("exercise validation rejects bad fields and client-supplied storage values", async () => {
  await signIn();
  for (const [field, values] of [
    ["activityName", [" ", "x".repeat(151), "Walk\0"]],
    ["durationMinutes", ["", "0", "-1", "1.5", "1.0", "1e2", "2147483648"]],
    ["intensity", ["", "MEDIUM"]],
    ["notes", ["notes\0"]],
  ] as const) {
    for (const value of values) {
      const result = await submitExercise(idle, {
        ...exerciseInput,
        [field]: value,
      });
      assert.equal(result.status, "error");
      assert.ok(
        result.fieldErrors?.[field]?.length,
        `Expected an error for ${field}`,
      );
    }
  }
  for (const field of ["patientId", "userId", "performedAt"]) {
    assert.equal(
      (await submitExercise(idle, { ...exerciseInput, [field]: "1" })).status,
      "error",
    );
  }
  for (const caloriesBurned of ["-1", "1e2", "0.001", "1000000"]) {
    const result = await submitExercise(idle, {
      ...exerciseInput,
      caloriesBurned,
    });
    assert.equal(result.status, "error");
    assert.ok(result.fieldErrors?.caloriesBurned?.length);
  }
  assert.equal(queryUsers.mock.callCount(), 0);
  assert.equal(refresh.mock.callCount(), 0);
});

test("exercise denies signed-out, non-patient and missing-origin requests", async () => {
  await assert.rejects(PatientExercisePage(), redirectTo("/login"));
  assert.equal((await submitExercise(idle, exerciseInput)).status, "error");

  useCognitoRole("NUTRITIONIST");
  await signIn(authResult(), "/nutritionist/dashboard");
  const denied = renderWithAppRouter(await PatientExercisePage());
  assert.match(denied, /Access denied/);
  assert.match(denied, /data-destination="\/nutritionist\/dashboard"/);
  assert.doesNotMatch(denied, /Log now/);
  assert.equal((await submitExercise(idle, exerciseInput)).status, "error");

  useCognitoRole("PATIENT");
  await signIn();
  requestHeaders.delete("origin");
  assert.equal((await submitExercise(idle, exerciseInput)).status, "error");
  assert.equal(queryUsers.mock.callCount(), 0);
  assert.equal(refresh.mock.callCount(), 0);
});

test("exercise reports a missing patient profile without inserting", async () => {
  await signIn();
  queryUsers.mock.mockImplementation(async () => ({ rows: [] }));
  const result = await submitExercise(idle, exerciseInput);
  assert.equal(result.status, "error");
  assert.match(result.message, /patient profile is missing/);
  assert.deepEqual(
    queryUsers.mock.calls.map(({ arguments: [query] }) => query.text),
    ["begin", `${exerciseProfileLookup} for update`, "commit"],
  );
  assert.deepEqual(queryUsers.mock.calls[1]?.arguments[1], [
    applicationUser.id,
  ]);
  assert.equal(refresh.mock.callCount(), 0);
});

test("two patients can only save and list their own exercise, ordered by time and ID and limited to 20", async () => {
  const secondUser = {
    ...applicationUser,
    id: otherProviderId,
    cognitoSub: "f9eeb291-affc-4b8e-817d-84ba67342230",
  };
  const profiles = new Map([
    [applicationUser.id, patientProfileId],
    [secondUser.id, otherProfileId],
  ]);
  const earlier = "2026-12-16T07:00:00.000Z";
  const later = "2026-12-16T08:00:00.000Z";
  const stored: {
    profile: string;
    id: string;
    activity: unknown;
    duration: unknown;
    intensity: unknown;
    performed: string;
    notes: unknown;
  }[] = Array.from({ length: 21 }, (_, index) => {
    const number = String(index + 1).padStart(2, "0");
    return {
      profile: patientProfileId,
      id: `exercise-${number}`,
      activity: `Earlier activity ${number}`,
      duration: 15,
      intensity: "LOW",
      performed: earlier,
      notes: null,
    };
  });
  let commits = 0;
  await signIn();
  findUserByCognitoSub.mock.mockImplementation(async (subject) => ({
    ...(subject === secondUser.cognitoSub ? secondUser : applicationUser),
    timezone: "Asia/Kathmandu",
  }));
  queryUsers.mock.mockImplementation(async ({ text }, params) => {
    if (text === "begin") return { rows: [] };
    if (text === "commit") {
      assert.equal(refresh.mock.callCount(), commits);
      commits += 1;
      return { rows: [] };
    }
    if (
      text === exerciseProfileLookup ||
      text === `${exerciseProfileLookup} for update`
    ) {
      const profile = profiles.get(String(params[0]));
      assert.ok(profile);
      return { rows: [[profile]] };
    }
    if (text.startsWith('insert into "exercise_logs"')) {
      assert.match(
        text,
        /values \(default, \$1, \$2, \$3, \$4, \$5, clock_timestamp\(\), \$6, default, default\) returning "id"$/,
      );
      const [profile, activity, duration, intensity, calories, notes] = params;
      assert.equal(calories, null);
      const id = stored.length === 21 ? "exercise-00" : "exercise-22";
      stored.push({
        profile: String(profile),
        id,
        activity,
        duration,
        intensity,
        performed: later,
        notes,
      });
      return { rows: [[id]] };
    }
    assert.match(
      text,
      /from "exercise_logs" where "exercise_logs"\."patient_id" in \(select "id" from "patient_profiles" where \("patient_profiles"\."id" = \$1 and "patient_profiles"\."user_id" = \$2\)\)/,
    );
    assert.match(
      text,
      /order by "exercise_logs"\."performed_at" desc, "exercise_logs"\."id" desc limit \$3$/,
    );
    const [profile, userId, limit] = params;
    assert.equal(profile, profiles.get(String(userId)));
    assert.equal(limit, 20);
    return {
      rows: stored
        .filter((entry) => entry.profile === profile)
        .sort(
          (a, b) =>
            b.performed.localeCompare(a.performed) || b.id.localeCompare(a.id),
        )
        .slice(0, Number(limit))
        .map(({ id, activity, duration, intensity, performed, notes }) => [
          id,
          activity,
          duration,
          intensity,
          performed,
          notes,
        ]),
    };
  });

  assert.deepEqual(
    await submitExercise(idle, {
      ...exerciseInput,
      activityName: "  Evening walk  ",
      notes: " \t ",
    }),
    { status: "saved" },
  );
  assert.deepEqual(stored.at(-1), {
    profile: patientProfileId,
    id: "exercise-00",
    activity: "Evening walk",
    duration: 35,
    intensity: "MODERATE",
    performed: later,
    notes: null,
  });
  assert.equal(commits, 1);
  assert.equal(refresh.mock.callCount(), 1);
  const firstMarkup = await renderExercise();
  assert.match(firstMarkup, /Log now/);
  assert.match(firstMarkup, /Saving records the current time/);
  assert.match(
    firstMarkup,
    /Evening walk[\s\S]*35 min[\s\S]*Moderate intensity[\s\S]*dateTime="2026-12-16T08:00:00\.000Z"/,
  );
  const history = firstMarkup.slice(firstMarkup.indexOf("Recent activity"));
  assert.deepEqual(
    [...history.matchAll(/>(Evening walk|Earlier activity \d{2})<\//g)].map(
      ([, activity]) => activity,
    ),
    [
      "Evening walk",
      ...Array.from(
        { length: 19 },
        (_, index) => `Earlier activity ${String(21 - index).padStart(2, "0")}`,
      ),
    ],
  );

  getUser.mock.mockImplementation(async () => ({
    UserAttributes: [{ Name: "sub", Value: secondUser.cognitoSub }],
    Username: "second-synthetic-user",
  }));
  await signIn(
    authResult({
      AccessToken: access({
        sub: secondUser.cognitoSub,
        username: "second-synthetic-user",
      }),
      IdToken: id({ sub: secondUser.cognitoSub, email: "second@example.test" }),
      RefreshToken: "second-synthetic-refresh",
    }),
  );
  const empty = await renderExercise();
  assert.match(empty, /You have no activity logged yet/);
  assert.doesNotMatch(empty, /Evening walk|Earlier activity/);

  const activityName = "🚲".repeat(150);
  assert.deepEqual(
    await submitExercise(idle, {
      activityName: `  ${activityName}  `,
      durationMinutes: "2147483647",
      intensity: "HIGH",
      notes: "  Park circuit  ",
    }),
    { status: "saved" },
  );
  assert.deepEqual(stored.at(-1), {
    profile: otherProfileId,
    id: "exercise-22",
    activity: activityName,
    duration: 2147483647,
    intensity: "HIGH",
    performed: later,
    notes: "Park circuit",
  });
  assert.equal(commits, 2);
  assert.equal(refresh.mock.callCount(), 2);
  const secondMarkup = await renderExercise();
  assert.match(secondMarkup, /High intensity[\s\S]*Park circuit/);
  assert.doesNotMatch(secondMarkup, /Evening walk|Earlier activity/);
});

test("exercise history shows a load error instead of an empty state on query failure", async () => {
  await signIn();
  queryUsers.mock.mockImplementationOnce(async () => ({
    rows: [[patientProfileId]],
  }));
  const markup = await renderExercise();
  assert.match(markup, /Recent activity couldn(?:'|&#x27;)t be loaded/);
  assert.doesNotMatch(markup, /no activity logged yet|Unexpected query/);
});

const legacyExercise = {
  id: "3b7f6e50-a022-4aeb-80d1-ac5fd0174f6d",
  activityName: "Park walk",
  durationMinutes: 30,
  intensity: "LOW",
  performedAt: "2026-12-16T07:00:00.000Z",
  notes: "First circuit",
  caloriesBurned: "120.50",
} as const;
const unavailableExercise = {
  status: "error",
  message:
    "This activity is unavailable. Reload this page to see your recent activity.",
};

test("exercise edit and deletion confirmation show the saved activity and original local time", () => {
  const performedLabel = patientDateTimeFormat("Asia/Kathmandu").format(
    new Date(legacyExercise.performedAt),
  );
  assert.match(performedLabel, /12:45:00 PM/);
  const activity = legacyExercise;
  const markup = renderWithAppRouter(
    createElement(ExerciseForm, {
      edit: {
        id: activity.id,
        initialDraft: {
          activityName: activity.activityName,
          durationMinutes: String(activity.durationMinutes),
          intensity: activity.intensity,
          caloriesBurned: "120.5",
          notes: activity.notes,
        },
        performedTime: createElement(
          "time",
          { dateTime: activity.performedAt },
          performedLabel,
        ),
        onCancel: mock.fn(),
        onSaved: mock.fn(),
      },
    }),
  );
  assert.match(markup, /value="Park walk"/);
  assert.match(markup, /name="durationMinutes"[^>]*value="30"/);
  assert.match(markup, /Low/);
  assert.match(markup, /<textarea[^>]*>First circuit<\/textarea>/);
  assert.match(
    markup,
    /<time dateTime="2026-12-16T07:00:00\.000Z">.*12:45:00 PM/,
  );
  assert.match(markup, /Save changes/);
  assert.match(markup, /<button[^>]*type="button"[^>]*>Cancel<\/button>/);
  assert.doesNotMatch(markup, /name="(?:performedAt|patientId)"/);
  assert.match(markup, /name="caloriesBurned"/);

  const onConfirm = mock.fn();
  for (const pending of [false, true]) {
    const dialog = renderWithAppRouter(
      createElement(
        AlertDialog,
        { open: true },
        createElement(ExerciseDeletePrompt, {
          entry: activity,
          pending,
          error: null,
          cancelRef: { current: null },
          onConfirm,
        }),
      ),
    );
    assert.match(dialog, /Delete this activity\?/);
    assert.match(
      dialog,
      /Park walk[\s\S]*30 min[\s\S]*dateTime="2026-12-16T07:00:00\.000Z"/,
    );
    const cancel = dialog.match(/<button[^>]*>Cancel<\/button>/)?.[0];
    const confirm = dialog.match(
      /<button[^>]*>(?:Delete activity|Deleting[^<]*)<\/button>/,
    )?.[0];
    assert.ok(cancel && confirm);
    assert.match(cancel, /data-slot="alert-dialog-cancel"/);
    assert.match(cancel, /type="button"/);
    assert.equal(/\bdisabled=""/.test(cancel), pending);
    assert.equal(/\bdisabled=""/.test(confirm), pending);
  }
  assert.equal(onConfirm.mock.callCount(), 0);
});

test("exercise changes reject invalid edits, protected fields and malformed IDs without writes", async () => {
  await signIn();
  for (const [field, value] of [
    ["activityName", "  "],
    ["activityName", "x".repeat(151)],
    ["durationMinutes", "35.5"],
    ["durationMinutes", "2147483648"],
    ["intensity", "MEDIUM"],
    ["notes", "notes\0"],
  ] as const) {
    const result = await submitExerciseCorrection(legacyExercise.id, idle, {
      ...exerciseInput,
      [field]: value,
    });
    assert.equal(result.status, "error");
    assert.ok(result.fieldErrors?.[field]?.length);
  }
  for (const field of ["performedAt", "patientId", "userId"]) {
    assert.equal(
      (
        await submitExerciseCorrection(legacyExercise.id, idle, {
          ...exerciseInput,
          [field]: "1",
        })
      ).status,
      "error",
    );
  }
  assert.deepEqual(
    await submitExerciseCorrection("bad-id", idle, exerciseInput),
    unavailableExercise,
  );
  assert.deepEqual(await submitExerciseDeletion("bad-id"), unavailableExercise);
  assert.equal(queryUsers.mock.callCount(), 0);
  assert.equal(refresh.mock.callCount(), 0);
});

test("exercise changes deny signed-out, non-patient and missing-origin requests", async () => {
  async function assertDenied() {
    assert.equal(
      (await submitExerciseCorrection(legacyExercise.id, idle, exerciseInput))
        .status,
      "error",
    );
    assert.equal(
      (await submitExerciseDeletion(legacyExercise.id)).status,
      "error",
    );
  }
  await assertDenied();
  useCognitoRole("NUTRITIONIST");
  await signIn(authResult(), "/nutritionist/dashboard");
  await assertDenied();
  useCognitoRole("PATIENT");
  await signIn();
  requestHeaders.delete("origin");
  await assertDenied();
  assert.equal(queryUsers.mock.callCount(), 0);
  assert.equal(refresh.mock.callCount(), 0);
});

test("exercise changes affect only owned entries, preserve legacy fields, and refresh the latest 20", async () => {
  await signIn();
  const newestId = "933a8721-8189-4b32-b4c3-526f40748a3f";
  const unownedId = "2bf0d93f-05fb-43ee-bdb8-401bb79e2b96";
  const unknownId = "0547ac0c-acf9-4ca6-a5f3-783f68f6ea61";
  const older = Array.from({ length: 19 }, (_, index) => ({
    ...legacyExercise,
    profile: patientProfileId,
    id: `00000000-0000-4000-8000-${String(index + 1).padStart(12, "0")}`,
    activityName: `Earlier ride ${String(index + 1).padStart(2, "0")}`,
    performedAt: "2026-12-15T07:00:00.000Z",
    notes: null,
  }));
  const oldest = older[0];
  assert.ok(oldest);
  const otherPatientEntry = {
    ...legacyExercise,
    id: unownedId,
    profile: otherProfileId,
  };
  const rows = [
    {
      ...legacyExercise,
      id: newestId,
      profile: patientProfileId,
      activityName: "Latest run",
      performedAt: "2026-12-16T08:00:00.000Z",
      notes: null,
    },
    { ...legacyExercise, profile: patientProfileId },
    ...older,
    otherPatientEntry,
  ];
  let hasProfile = true;
  queryUsers.mock.mockImplementation(async ({ text }, params) => {
    if (text === exerciseProfileLookup) {
      assert.deepEqual(params, [applicationUser.id]);
      return { rows: hasProfile ? [[patientProfileId]] : [] };
    }
    if (text.startsWith('update "exercise_logs"')) {
      assert.equal(
        text,
        'update "exercise_logs" set "activity_name" = $1, "duration_minutes" = $2, "intensity" = $3, "notes" = $4 where ("exercise_logs"."id" = $5 and "exercise_logs"."patient_id" in (select "id" from "patient_profiles" where "patient_profiles"."user_id" = $6)) returning "id"',
      );
      const [name, duration, intensity, notes, id, userId] = params;
      assert.equal(userId, applicationUser.id);
      const entry = rows.find(
        (row) =>
          hasProfile && row.id === id && row.profile === patientProfileId,
      );
      if (!entry) return { rows: [] };
      assert.deepEqual(
        [name, duration, intensity, notes],
        ["Park circuit", 45, "HIGH", null],
      );
      Object.assign(entry, {
        activityName: name,
        durationMinutes: duration,
        intensity,
        notes,
      });
      return { rows: [[entry.id]] };
    }
    if (text.startsWith('delete from "exercise_logs"')) {
      assert.equal(
        text,
        'delete from "exercise_logs" where ("exercise_logs"."id" = $1 and "exercise_logs"."patient_id" in (select "id" from "patient_profiles" where "patient_profiles"."user_id" = $2)) returning "id"',
      );
      const [id, userId] = params;
      assert.equal(userId, applicationUser.id);
      const index = rows.findIndex(
        (row) =>
          hasProfile && row.id === id && row.profile === patientProfileId,
      );
      if (index < 0) return { rows: [] };
      rows.splice(index, 1);
      return { rows: [[id]] };
    }
    assert.match(
      text,
      /order by "exercise_logs"\."performed_at" desc, "exercise_logs"\."id" desc limit \$3$/,
    );
    assert.deepEqual(params, [patientProfileId, applicationUser.id, 20]);
    return {
      rows: rows
        .filter((row) => row.profile === patientProfileId)
        .sort(
          (a, b) =>
            b.performedAt.localeCompare(a.performedAt) ||
            b.id.localeCompare(a.id),
        )
        .slice(0, 20)
        .map(
          ({
            id,
            activityName,
            durationMinutes,
            intensity,
            performedAt,
            notes,
          }) => [
            id,
            activityName,
            durationMinutes,
            intensity,
            performedAt,
            notes,
          ],
        ),
    };
  });

  const correction = {
    activityName: "  Park circuit  ",
    durationMinutes: "45",
    intensity: "HIGH",
    notes: "  \t  ",
  };
  const before = await renderExercise();
  assert.match(before, /aria-label="Edit Park walk"/);
  assert.match(before, /aria-label="Delete Park walk"/);
  assert.doesNotMatch(before, /Earlier ride 01/);

  for (const id of [unownedId, unknownId]) {
    assert.deepEqual(
      await submitExerciseCorrection(id, idle, correction),
      unavailableExercise,
    );
    assert.deepEqual(await submitExerciseDeletion(id), unavailableExercise);
  }
  hasProfile = false;
  assert.deepEqual(
    await submitExerciseCorrection(legacyExercise.id, idle, correction),
    unavailableExercise,
  );
  assert.deepEqual(
    await submitExerciseDeletion(legacyExercise.id),
    unavailableExercise,
  );
  assert.equal(refresh.mock.callCount(), 0);
  hasProfile = true;

  assert.deepEqual(
    await submitExerciseCorrection(legacyExercise.id, idle, correction),
    { status: "saved" },
  );
  assert.deepEqual(
    rows.find((row) => row.id === legacyExercise.id),
    {
      ...legacyExercise,
      profile: patientProfileId,
      activityName: "Park circuit",
      durationMinutes: 45,
      intensity: "HIGH",
      notes: null,
    },
  );
  assert.equal(refresh.mock.callCount(), 1);
  const edited = await renderExercise();
  assert.match(
    edited,
    /Latest run[\s\S]*Park circuit[\s\S]*45 min[\s\S]*High intensity[\s\S]*Earlier ride 19/,
  );
  assert.match(edited, /<time dateTime="2026-12-16T07:00:00\.000Z">/);
  assert.doesNotMatch(edited, /First circuit|Earlier ride 01/);

  assert.deepEqual(await submitExerciseDeletion(legacyExercise.id), {
    status: "deleted",
  });
  assert.equal(refresh.mock.callCount(), 2);
  const refilled = await renderExercise();
  assert.match(refilled, /Latest run[\s\S]*Earlier ride 01/);
  assert.doesNotMatch(refilled, /Park circuit|Park walk/);
  assert.deepEqual(
    await submitExerciseDeletion(legacyExercise.id),
    unavailableExercise,
  );
  assert.deepEqual(
    await submitExerciseCorrection(legacyExercise.id, idle, correction),
    unavailableExercise,
  );
  assert.equal(refresh.mock.callCount(), 2);

  for (const id of [newestId, ...older.map((row) => row.id)]) {
    assert.deepEqual(await submitExerciseDeletion(id), { status: "deleted" });
  }
  assert.deepEqual(rows, [otherPatientEntry]);
  assert.match(await renderExercise(), /You have no activity logged yet/);
});
