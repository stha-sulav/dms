import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import {
  CodeDeliveryFailureException,
  CodeMismatchException,
  ConfirmForgotPasswordCommand,
  ExpiredCodeException,
  ForgotPasswordCommand,
  GetUserCommand,
  InternalErrorException,
  InvalidEmailRoleAccessPolicyException,
  InvalidParameterException,
  InvalidPasswordException,
  LimitExceededException,
  NotAuthorizedException,
  PasswordHistoryPolicyViolationException,
  TooManyFailedAttemptsException,
  TooManyRequestsException,
  UserNotFoundException,
} from "@aws-sdk/client-cognito-identity-provider";
import { ResponseCookies } from "next/dist/compiled/@edge-runtime/cookies";
import { createElement } from "react";
import ForgotPasswordPage from "@/app/(auth)/forgot-password/page";
import AuthLayout from "@/app/(auth)/layout";
import LoginPage from "@/app/(auth)/login/page";
import ResetPasswordPage from "@/app/(auth)/reset-password/page";
import { renderWithAppRouter } from "@/shared/components/route-button-test-support";
import {
  getResendDeadline,
  getResendSecondsRemaining,
} from "../components/resend-cooldown";
import { PasswordResetSuccess } from "../components/reset-password-form";
import {
  forgotPasswordSchema,
  resetPasswordSchema,
} from "../schemas/password-recovery-schema";
import { registrationSchema } from "../schemas/registration-schema";
import { requestPasswordRecovery } from "./password-recovery";
import {
  submitPasswordReset,
  submitRecoveryRequest,
} from "./password-recovery-actions";
import { cookieName, epochSeconds, setSessionCookies } from "./session-cookies";
import {
  addToGroup,
  adminGetUser,
  confirmReset,
  cookieJar,
  createProfile,
  findUserByCognitoSub,
  getCognitoConnection,
  getUser,
  initiate,
  queryUsers,
  requestHeaders,
  requestReset,
  revoke,
  setCookie,
} from "./session-test-setup.mjs";

const email = "  Patient@Example.TEST  ";
const normalizedEmail = "patient@example.test";
const password = "  Synthetic!Pass1  ";
const fields = {
  email,
  code: "  001234  ",
  password,
  confirmPassword: password,
};
const clientInput = {
  ClientId: "syntheticclientid",
  Username: normalizedEmail,
  SecretHash: "FKkVOYCZuvMklqCOa74z6+dX7k+esC0oyd7uvnv7PVU=",
};
const privateError = {
  $metadata: { requestId: "private-fixture" },
  message: `private-fixture ${password} 001234`,
};
class UnexpectedProviderError extends Error {
  constructor({ message }: typeof privateError) {
    super(message);
  }
}

const accepted = {
  status: "accepted",
  message:
    "If an eligible account exists for this email address, you will receive a password reset code.",
};
const genericCodeError = {
  status: "error",
  message:
    "We could not reset your password. Check the email address and code, or request a new code.",
};
const rateError = {
  status: "error",
  message: "Too many attempts. Wait a few minutes and try again.",
};
const unavailableReset = {
  status: "error",
  message: "Password reset is temporarily unavailable. Try again later.",
};
const key = Buffer.from("ab".repeat(32), "hex");

function data(input: Record<string, string>) {
  const form = new FormData();
  for (const [name, value] of Object.entries(input)) form.append(name, value);
  return form;
}

beforeEach(() => {
  requestHeaders.set("origin", "https://dms.example.test");
  process.env.AUTH_SESSION_SECRET = key.toString("hex");
  cookieJar.clear();
  for (const operation of [
    addToGroup,
    adminGetUser,
    requestReset,
    confirmReset,
    getUser,
    initiate,
    revoke,
    setCookie,
    findUserByCognitoSub,
    createProfile,
    queryUsers,
  ])
    operation.mock.resetCalls();
});

test("request validation accepts a valid email", () => {
  assert.deepEqual(forgotPasswordSchema.parse({ email: normalizedEmail }), {
    email: normalizedEmail,
  });
});

test("request validation normalizes the email", () => {
  assert.deepEqual(forgotPasswordSchema.parse({ email }), {
    email: normalizedEmail,
  });
});

for (const [name, input] of [
  ["invalid email", { email: "bad" }],
  ["empty email", { email: "   " }],
  ["an unexpected field", { email, extra: "fixture" }],
  ["a submitted role", { email, role: "ADMIN" }],
  ["a submitted user ID", { email, userId: "fixture" }],
] as const) {
  test(`request rejects ${name} before calling Cognito`, async () => {
    assert.equal((await submitRecoveryRequest(data(input))).status, "error");
    assert.equal(requestReset.mock.callCount(), 0);
  });
}

test("reset trims the code and preserves its leading zeros and exact passwords", () => {
  assert.deepEqual(resetPasswordSchema.parse(fields), {
    email: normalizedEmail,
    code: "001234",
    password,
    confirmPassword: password,
  });
});

for (const [name, input, field] of [
  ["a short code", { code: "12345" }, "code"],
  ["a long code", { code: "0001234" }, "code"],
  ["a code containing letters", { code: "00a234" }, "code"],
  ["a non-ASCII code", { code: "００１２３４" }, "code"],
  ["an empty code", { code: " " }, "code"],
  ["a weak password", { password: "low", confirmPassword: "low" }, "password"],
  [
    "a mismatched password",
    { confirmPassword: password.trim() },
    "confirmPassword",
  ],
] as const) {
  test(`reset returns a field error for ${name}`, async () => {
    const result = await submitPasswordReset(data({ ...fields, ...input }));
    assert.equal(result.status, "error");
    assert.ok(result.fieldErrors?.[field]?.length);
    assert.equal(confirmReset.mock.callCount(), 0);
  });
}

test("reset requires a string code", () => {
  assert.equal(
    resetPasswordSchema.safeParse({ ...fields, code: 123456 }).success,
    false,
  );
});

test("reset and registration apply the same password rules at boundaries", () => {
  for (const [value, valid] of [
    ["Short1!", false],
    ["ValidP1!", true],
    ["nouppercase1!", false],
    ["NOLOWERCASE1!", false],
    ["NoNumber!", false],
    ["NoSpecial1", false],
    ["ValidP1!".padEnd(256, " "), true],
    ["ValidP1!".padEnd(257, " "), false],
    [password, true],
  ] as const) {
    const input = { email, password: value, confirmPassword: value };
    assert.equal(
      registrationSchema.safeParse({ ...input, fullName: "Synthetic Patient" })
        .success,
      valid,
    );
    assert.equal(
      resetPasswordSchema.safeParse({ ...input, code: "123456" }).success,
      valid,
    );
  }
});

test("form actions reject unexpected, repeated and non-string inputs", async () => {
  const duplicate = data({ email });
  duplicate.append("email", "other@example.test");
  const withFile = data({ email });
  withFile.set("email", new Blob(["synthetic"]), "fixture.txt");
  assert.deepEqual(await submitRecoveryRequest(withFile), {
    status: "error",
    message: "Check the highlighted fields and try again.",
    fieldErrors: { email: ["Enter your email address."] },
  });
  const invalid = [
    await submitRecoveryRequest(duplicate),
    await submitPasswordReset(data({ ...fields, role: "DOCTOR" })),
    await submitPasswordReset(data({ ...fields, userId: "fixture" })),
    await submitPasswordReset(data({ ...fields, extra: "fixture" })),
  ];
  for (const result of invalid) {
    assert.deepEqual(result, {
      status: "error",
      message:
        "This form could not be submitted. Reload the page and try again.",
    });
  }
  assert.equal(requestReset.mock.callCount(), 0);
  assert.equal(confirmReset.mock.callCount(), 0);
});

test("request and resend use the same ForgotPasswordCommand and safely ignore Next metadata", async () => {
  assert.deepEqual(
    await submitRecoveryRequest(data({ email, $ACTION_KEY: "synthetic" })),
    accepted,
  );
  assert.deepEqual(await submitRecoveryRequest(data({ email })), accepted);
  assert.equal(requestReset.mock.callCount(), 2);
  for (const call of requestReset.mock.calls) {
    const command = call.arguments[0];
    assert.ok(command instanceof ForgotPasswordCommand);
    assert.deepEqual(command.input, clientInput);
  }
});

for (const [name, ErrorType] of [
  ["unknown account", UserNotFoundException],
  ["unauthorized account", NotAuthorizedException],
  ["unverified account", InvalidParameterException],
  ["delivery failure", CodeDeliveryFailureException],
  ["recovery quota exhaustion", LimitExceededException],
  ["throttling", TooManyRequestsException],
  ["email role policy failure", InvalidEmailRoleAccessPolicyException],
  ["internal provider failure", InternalErrorException],
  ["unexpected provider failure", UnexpectedProviderError],
] as const) {
  test(`request uses the generic response for ${name}`, async () => {
    requestReset.mock.mockImplementationOnce(async () => {
      throw new ErrorType(privateError);
    });
    assert.deepEqual(await submitRecoveryRequest(data({ email })), accepted);
  });
}

test("request distinguishes infrastructure failure internally", async () => {
  requestReset.mock.mockImplementationOnce(async () => {
    throw new InternalErrorException(privateError);
  });
  assert.equal(
    await requestPasswordRecovery({ email: normalizedEmail }),
    "provider-unavailable",
  );
});

test("missing Cognito configuration fails safely without issuing commands", async () => {
  getCognitoConnection.mock.mockImplementationOnce(() => null);
  assert.deepEqual(await submitRecoveryRequest(data({ email })), {
    status: "error",
    message: "Password recovery is temporarily unavailable. Try again later.",
  });
  getCognitoConnection.mock.mockImplementationOnce(() => null);
  assert.deepEqual(await submitPasswordReset(data(fields)), unavailableReset);
  assert.equal(requestReset.mock.callCount(), 0);
  assert.equal(confirmReset.mock.callCount(), 0);
});

test("reset sends only the normalized username, code, exact password and confidential client fields", async () => {
  assert.deepEqual(
    await submitPasswordReset(data({ ...fields, $ACTION_KEY: "fixture" })),
    { status: "reset" },
  );
  const command = confirmReset.mock.calls[0]?.arguments[0];
  assert.ok(command instanceof ConfirmForgotPasswordCommand);
  assert.deepEqual(command.input, {
    ...clientInput,
    ConfirmationCode: "001234",
    Password: password,
  });
  assert.equal(cookieJar.size, 0);
  for (const operation of [
    addToGroup,
    adminGetUser,
    initiate,
    revoke,
    setCookie,
    findUserByCognitoSub,
    createProfile,
    queryUsers,
  ]) {
    assert.equal(operation.mock.callCount(), 0);
  }
});

for (const [name, ErrorType, expected] of [
  ["incorrect code", CodeMismatchException, genericCodeError],
  ["unknown user", UserNotFoundException, genericCodeError],
  ["unauthorized account", NotAuthorizedException, genericCodeError],
  ["invalid parameters", InvalidParameterException, genericCodeError],
  [
    "expired code",
    ExpiredCodeException,
    {
      status: "error",
      message: "This code has expired. Request a new code and try again.",
    },
  ],
  [
    "invalid password",
    InvalidPasswordException,
    {
      status: "error",
      message: "Choose a different password and try again.",
      fieldErrors: {
        password: [
          "Cognito rejected this password. Try another password that meets the requirements.",
        ],
      },
    },
  ],
  [
    "password history rejection",
    PasswordHistoryPolicyViolationException,
    {
      status: "error",
      message: "Choose a different password and try again.",
      fieldErrors: {
        password: ["Choose a password you have not used recently."],
      },
    },
  ],
  ["too many failed attempts", TooManyFailedAttemptsException, rateError],
  ["throttling", TooManyRequestsException, rateError],
  ["quota exhaustion", LimitExceededException, rateError],
  ["internal failure", InternalErrorException, unavailableReset],
  ["unexpected failure", UnexpectedProviderError, unavailableReset],
] as const) {
  test(`reset safely handles ${name}`, async () => {
    confirmReset.mock.mockImplementationOnce(async () => {
      throw new ErrorType(privateError);
    });
    assert.deepEqual(await submitPasswordReset(data(fields)), expected);
    assert.equal(setCookie.mock.callCount(), 0);
  });
}

for (const origin of [null, "null", "file:///synthetic"]) {
  test(`recovery actions reject browser Origin ${String(origin)}`, async () => {
    if (origin === null) requestHeaders.delete("origin");
    else requestHeaders.set("origin", origin);
    assert.equal(
      (await submitRecoveryRequest(data({ email }))).status,
      "error",
    );
    assert.equal((await submitPasswordReset(data(fields))).status, "error");
    assert.equal(requestReset.mock.callCount(), 0);
    assert.equal(confirmReset.mock.callCount(), 0);
  });
}

const sessionSubject = "synthetic-session-sub";
const sessionAccess = "synthetic-access";
function seedSession() {
  const expiresAt = epochSeconds() + 300;
  const responseCookies = new ResponseCookies(new Headers());
  assert.equal(
    setSessionCookies(
      responseCookies,
      {
        accessToken: sessionAccess,
        idToken: "synthetic-id",
        refreshToken: "synthetic-refresh",
      },
      {
        identity: {
          sub: sessionSubject,
          email: normalizedEmail,
          emailVerified: true,
        },
        accessExpiresAt: expiresAt,
        idExpiresAt: expiresAt,
      },
      expiresAt,
      key,
    ),
    true,
  );
  for (const { name, value, expires, ...options } of responseCookies.getAll()) {
    assert.ok(expires instanceof Date);
    cookieJar.set(name, { name, value, options: { ...options, expires } });
  }
}

function currentUser(
  address = normalizedEmail,
  sub = sessionSubject,
  verified = "true",
) {
  getUser.mock.mockImplementationOnce(async () => ({
    Username: "synthetic-user",
    UserAttributes: [
      { Name: "sub", Value: sub },
      { Name: "email", Value: address },
      { Name: "email_verified", Value: verified },
    ],
  }));
}

test("success expires only the four matching local session cookies", async () => {
  seedSession();
  currentUser();
  assert.deepEqual(await submitPasswordReset(data(fields)), {
    status: "reset",
  });
  const command = getUser.mock.calls[0]?.arguments[0];
  assert.ok(command instanceof GetUserCommand);
  assert.deepEqual(command.input, { AccessToken: sessionAccess });
  assert.equal(cookieJar.size, 0);
  assert.equal(setCookie.mock.callCount(), 4);
  for (const call of setCookie.mock.calls) {
    const [, value, options] = call.arguments;
    assert.equal(value, "");
    assert.equal(options.expires.getTime(), 0);
  }
  assert.equal(revoke.mock.callCount(), 0);
  assert.equal(initiate.mock.callCount(), 0);
  assert.equal(queryUsers.mock.callCount(), 0);
});

for (const [name, configure] of [
  [
    "an unrelated current email even if the old session used the recovered address",
    () => currentUser("other@example.test"),
  ],
  [
    "a different Cognito subject",
    () => currentUser(normalizedEmail, "unrelated-sub"),
  ],
  [
    "an unverified current email",
    () => currentUser(normalizedEmail, sessionSubject, "false"),
  ],
  [
    "an expired or rejected access token",
    () =>
      getUser.mock.mockImplementationOnce(async () => {
        throw new NotAuthorizedException(privateError);
      }),
  ],
  [
    "session cookies without an access token",
    () => cookieJar.delete(cookieName("access")),
  ],
  [
    "an access token that fails the signed metadata check",
    () => {
      const access = cookieJar.get(cookieName("access"));
      assert.ok(access);
      cookieJar.set(access.name, { ...access, value: "substituted-token" });
    },
  ],
] as const) {
  test(`success preserves cookies for ${name}`, async () => {
    seedSession();
    configure();
    const before = [...cookieJar];
    assert.deepEqual(await submitPasswordReset(data(fields)), {
      status: "reset",
    });
    assert.deepEqual([...cookieJar], before);
    assert.equal(setCookie.mock.callCount(), 0);
    assert.equal(revoke.mock.callCount(), 0);
    assert.equal(queryUsers.mock.callCount(), 0);
  });
}

test("failed reset leaves even the matching session untouched", async () => {
  seedSession();
  currentUser();
  confirmReset.mock.mockImplementationOnce(async () => {
    throw new CodeMismatchException(privateError);
  });
  assert.deepEqual(await submitPasswordReset(data(fields)), genericCodeError);
  assert.equal(setCookie.mock.callCount(), 0);
  assert.equal(cookieJar.size, 4);
});

test("cooldown starts at 60 seconds and applies an absolute deadline", () => {
  const now = 1_000_000;
  const end = getResendDeadline(now);
  assert.equal(getResendSecondsRemaining(end, now), 60);
  assert.equal(getResendSecondsRemaining(end, end - 1), 1);
  assert.equal(getResendSecondsRemaining(end, end), 0);
  assert.equal(getResendSecondsRemaining(end, end + 10_000), 0);
});

test("login renders recovery and the other authentication destinations as buttons", () => {
  const markup = renderWithAppRouter(createElement(LoginPage));
  assert.match(
    markup,
    /<button[^>]*data-destination="\/forgot-password"[^>]*>Forgot password\?/,
  );
  assert.match(markup, /<button[^>]*data-destination="\/register"/);
  assert.match(markup, /<button[^>]*data-destination="\/verify-email"/);
});

test("forgot password renders the shared branding, request form and manual navigation", () => {
  const markup = renderWithAppRouter(
    createElement(AuthLayout, null, createElement(ForgotPasswordPage)),
  );
  assert.match(markup, /Diabetes Management System/);
  assert.match(markup, /Forgot password/);
  assert.match(markup, /Send reset code/);
  assert.match(markup, /data-destination="\/reset-password"/);
  assert.match(markup, /data-destination="\/login"/);
});

test("direct reset navigation renders editable fields without reading the clock during prerender", (t) => {
  t.mock.method(Date, "now", () => {
    throw new Error("Date.now() is unavailable during prerender");
  });
  const markup = renderWithAppRouter(
    createElement(AuthLayout, null, createElement(ResetPasswordPage)),
  );
  assert.match(markup, /name="email"[^>]*value=""/);
  const codeInput = markup.match(/<input[^>]*name="code"[^>]*>/)?.[0];
  assert.ok(codeInput);
  assert.match(codeInput, /autoComplete="one-time-code"/i);
  assert.match(codeInput, /inputMode="numeric"/i);
  assert.match(codeInput, /type="text"/);
  assert.equal((markup.match(/autoComplete="new-password"/gi) ?? []).length, 2);
  assert.match(markup, /Show confirm new password/);
  assert.match(markup, /Resend recovery code/);
  assert.match(markup, /data-destination="\/login"/);
});

test("the successful reset confirmation contains no sensitive inputs", () => {
  const markup = renderWithAppRouter(createElement(PasswordResetSuccess));
  assert.match(markup, /Your password has been reset successfully\./);
  assert.match(markup, /You can now sign in with your new password\./);
  assert.doesNotMatch(markup, /<input/);
});
