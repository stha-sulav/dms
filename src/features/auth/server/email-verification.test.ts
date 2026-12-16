import assert from "node:assert/strict";
import { test } from "node:test";
import {
  AliasExistsException,
  CodeDeliveryFailureException,
  CodeMismatchException,
  ConfirmSignUpCommand,
  ExpiredCodeException,
  InternalErrorException,
  InvalidParameterException,
  LimitExceededException,
  NotAuthorizedException,
  ResendConfirmationCodeCommand,
  TooManyFailedAttemptsException,
  TooManyRequestsException,
  UserNotFoundException,
  UsernameExistsException,
} from "@aws-sdk/client-cognito-identity-provider";
import { createElement } from "react";
import AuthLayout from "@/app/(auth)/layout";
import VerifyEmailPage from "@/app/(auth)/verify-email/page";
import {
  getResendSecondsRemaining,
  RESEND_COOLDOWN_SECONDS,
} from "@/features/auth/components/resend-cooldown";
import {
  emailConfirmationSchema,
  resendConfirmationSchema,
} from "@/features/auth/schemas/email-verification-schema";
import { renderWithAppRouter } from "@/shared/components/route-button-test-support";
import {
  confirmRegistration,
  resendConfirmationCode,
} from "./email-verification";
import {
  submitConfirmationResend,
  submitEmailConfirmation,
} from "./email-verification-actions";
import { submitRegistration } from "./registration-action";
import { confirm, resend, signup } from "./registration-test-setup.mjs";

const email = "  Patient@Example.TEST  ";
const normalizedEmail = "patient@example.test";
const code = "  001234  ";
const expectedHash = "FKkVOYCZuvMklqCOa74z6+dX7k+esC0oyd7uvnv7PVU=";
const confirmation = { email, code };
const providerError = {
  $metadata: { requestId: "synthetic-private-request-id" },
  message: "synthetic-private-details 001234 synthetic-secret",
};
const invalidFormMessage =
  "This form could not be submitted. Reload the page and try again.";
const invalidCodeMessage =
  "We could not verify your email. Check the email address and code, or request a new code.";
const acceptedResend = {
  status: "accepted",
  message:
    "If your account is eligible for verification, a new confirmation code will be sent to your email.",
};

function formDataFor(input: Record<string, string>) {
  const data = new FormData();
  for (const [name, value] of Object.entries(input)) data.append(name, value);
  return data;
}

test("confirmation accepts and normalizes email and trims the code without losing leading zeros", () => {
  assert.deepEqual(emailConfirmationSchema.parse(confirmation), {
    email: normalizedEmail,
    code: "001234",
  });
});

test("resend accepts and normalizes email", () => {
  assert.deepEqual(resendConfirmationSchema.parse({ email }), {
    email: normalizedEmail,
  });
});

for (const [description, fields, field, message] of [
  [
    "invalid email",
    { email: "invalid-email" },
    "email",
    "Enter a valid email address.",
  ],
  ["empty code", { code: "  " }, "code", "Enter your confirmation code."],
  [
    "short code",
    { code: "01234" },
    "code",
    "Enter the six-digit code from your email.",
  ],
  [
    "long code",
    { code: "0123456" },
    "code",
    "Enter the six-digit code from your email.",
  ],
  [
    "non-numeric code",
    { code: "01x345" },
    "code",
    "Enter the six-digit code from your email.",
  ],
] as const) {
  test(`confirmation rejects ${description} with a field error before calling Cognito`, async () => {
    const callCount = confirm.mock.callCount();
    assert.deepEqual(
      await submitEmailConfirmation(
        formDataFor({ ...confirmation, ...fields }),
      ),
      {
        status: "error",
        message: "Check the highlighted fields and try again.",
        fieldErrors: { [field]: [message] },
      },
    );
    assert.equal(confirm.mock.callCount(), callCount);
  });
}

test("the code schema requires a string", () => {
  assert.equal(
    emailConfirmationSchema.safeParse({ email, code: 123456 }).success,
    false,
  );
});

test("resend rejects invalid email with a field error before calling Cognito", async () => {
  const callCount = resend.mock.callCount();
  assert.deepEqual(
    await submitConfirmationResend(formDataFor({ email: "invalid" })),
    {
      status: "error",
      message: "Check the highlighted fields and try again.",
      fieldErrors: { email: ["Enter a valid email address."] },
    },
  );
  assert.equal(resend.mock.callCount(), callCount);
});

test("both actions reject unexpected and repeated fields without reflecting them", async () => {
  const confirmCount = confirm.mock.callCount();
  const resendCount = resend.mock.callCount();
  const duplicateCode = formDataFor(confirmation);
  duplicateCode.append("code", "654321");
  const duplicateEmail = formDataFor({ email });
  duplicateEmail.append("email", "other@example.test");
  for (const result of [
    await submitEmailConfirmation(
      formDataFor({ ...confirmation, role: "ADMIN" }),
    ),
    await submitEmailConfirmation(duplicateCode),
    await submitConfirmationResend(formDataFor(confirmation)),
    await submitConfirmationResend(duplicateEmail),
  ]) {
    assert.deepEqual(result, { status: "error", message: invalidFormMessage });
  }
  assert.equal(confirm.mock.callCount(), confirmCount);
  assert.equal(resend.mock.callCount(), resendCount);
});

test("confirmation sends the normalized email, exact code and expected secret hash without forcing alias migration", async () => {
  const result = await submitEmailConfirmation(
    formDataFor({
      ...confirmation,
      $ACTION_KEY: "synthetic-action-key",
    }),
  );
  const command = confirm.mock.calls.at(-1)?.arguments[0];
  assert.ok(command instanceof ConfirmSignUpCommand);
  assert.deepEqual(command.input, {
    ClientId: "syntheticclientid",
    Username: normalizedEmail,
    ConfirmationCode: "001234",
    SecretHash: expectedHash,
    ForceAliasCreation: false,
  });
  assert.deepEqual(result, {
    status: "setup-retry",
    message:
      "Email verified. Patient account setup is temporarily unavailable. Use Retry patient account setup below.",
  });
});

test("resend sends only the confidential client fields and omits Cognito delivery details from the public result", async () => {
  const result = await submitConfirmationResend(formDataFor({ email }));
  const command = resend.mock.calls.at(-1)?.arguments[0];
  assert.ok(command instanceof ResendConfirmationCodeCommand);
  assert.deepEqual(command.input, {
    ClientId: "syntheticclientid",
    Username: normalizedEmail,
    SecretHash: expectedHash,
  });
  assert.deepEqual(result, acceptedResend);
});

for (const [description, ErrorType, message] of [
  ["incorrect code", CodeMismatchException, invalidCodeMessage],
  ["unknown account", UserNotFoundException, invalidCodeMessage],
  ["already confirmed account", NotAuthorizedException, invalidCodeMessage],
  ["alias conflict", AliasExistsException, invalidCodeMessage],
  ["invalid parameters", InvalidParameterException, invalidCodeMessage],
  [
    "expired code",
    ExpiredCodeException,
    "This code has expired. Request a new code and try again.",
  ],
  [
    "too many failed attempts",
    TooManyFailedAttemptsException,
    "Too many attempts. Wait a few minutes and try again.",
  ],
  [
    "throttling",
    TooManyRequestsException,
    "Too many attempts. Wait a few minutes and try again.",
  ],
  [
    "quota exhaustion",
    LimitExceededException,
    "Too many attempts. Wait a few minutes and try again.",
  ],
  [
    "unexpected provider failure",
    InternalErrorException,
    "Email verification is temporarily unavailable. Try again later.",
  ],
] as const) {
  test(`confirmation handles ${description} with a safe response`, async () => {
    confirm.mock.mockImplementationOnce(async () => {
      throw new ErrorType(providerError);
    });
    assert.deepEqual(await submitEmailConfirmation(formDataFor(confirmation)), {
      status: "error",
      message,
    });
  });
}

for (const [description, ErrorType] of [
  ["unknown account", UserNotFoundException],
  ["already confirmed account", NotAuthorizedException],
  ["delivery failure", CodeDeliveryFailureException],
  ["quota exhaustion", LimitExceededException],
  ["throttling", TooManyRequestsException],
  ["invalid parameters", InvalidParameterException],
] as const) {
  test(`resend handles ${description} with the same public response as success`, async () => {
    resend.mock.mockImplementationOnce(async () => {
      throw new ErrorType(providerError);
    });
    assert.deepEqual(
      await submitConfirmationResend(formDataFor({ email })),
      acceptedResend,
    );
  });
}

test("resend hides unexpected provider error details", async () => {
  resend.mock.mockImplementationOnce(async () => {
    throw new InternalErrorException(providerError);
  });
  assert.deepEqual(await submitConfirmationResend(formDataFor({ email })), {
    status: "error",
    message: "We could not process your request right now. Try again later.",
  });
});

test("both services handle missing configuration safely", async () => {
  assert.equal(
    await confirmRegistration(
      emailConfirmationSchema.parse(confirmation),
      () => null,
    ),
    "unavailable",
  );
  assert.equal(
    await resendConfirmationCode(
      resendConfirmationSchema.parse({ email }),
      () => null,
    ),
    "unavailable",
  );
});

test("unconfirmed registration, duplicate signup and delivery failure share a verification response without returning credentials", async () => {
  const signupInput = formDataFor({
    email,
    fullName: "Sample Patient",
    password: "Sample!23",
    confirmPassword: "Sample!23",
  });
  assert.deepEqual(await submitRegistration({ status: "idle" }, signupInput), {
    status: "check-email",
  });
  for (const ErrorType of [
    UsernameExistsException,
    CodeDeliveryFailureException,
  ]) {
    signup.mock.mockImplementationOnce(async () => {
      throw new ErrorType(providerError);
    });
    assert.deepEqual(
      await submitRegistration({ status: "idle" }, signupInput),
      { status: "check-email" },
    );
  }
  assert.deepEqual(await submitEmailConfirmation(formDataFor(confirmation)), {
    status: "setup-retry",
    message:
      "Email verified. Patient account setup is temporarily unavailable. Use Retry patient account setup below.",
  });
});

test("resend countdown starts at 60 and uses the deadline after delays", () => {
  const start = 10_000;
  const deadline = start + RESEND_COOLDOWN_SECONDS * 1000;
  assert.equal(getResendSecondsRemaining(deadline, start), 60);
  assert.equal(getResendSecondsRemaining(deadline, start + 20_250), 40);
  assert.equal(getResendSecondsRemaining(deadline, deadline - 1), 1);
  assert.equal(getResendSecondsRemaining(deadline, deadline), 0);
  assert.equal(getResendSecondsRemaining(deadline, deadline + 5_000), 0);
});

test("the public verification page renders an editable email and an accessible code input without a handoff", () => {
  const page = renderWithAppRouter(
    AuthLayout({ children: createElement(VerifyEmailPage) }),
  );
  assert.match(page, /Verify your email/);
  assert.match(page, /<input[^>]+id="verify-email"[^>]+value=""/);
  assert.match(page, /inputMode="numeric"/i);
  assert.match(page, /autoComplete="one-time-code"/i);
  assert.match(page, /data-destination="\/register"/);
});
