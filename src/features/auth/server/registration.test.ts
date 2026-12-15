import assert from "node:assert/strict";
import { test } from "node:test";
import {
  CodeDeliveryFailureException,
  InternalErrorException,
  InvalidParameterException,
  InvalidPasswordException,
  LimitExceededException,
  SignUpCommand,
  TooManyRequestsException,
  UsernameExistsException,
} from "@aws-sdk/client-cognito-identity-provider";
import { registrationSchema } from "@/features/auth/schemas/registration-schema";
import { createCognitoSecretHash } from "@/server/auth/cognito-secret-hash";
import { parseCognitoConfig } from "@/server/config/cognito-config";
import { registerPatient } from "./register-patient";
import { submitRegistration } from "./registration-action";
import { signup } from "./registration-test-setup.mjs";

const syntheticConfig = {
  AWS_REGION: "us-east-1",
  COGNITO_USER_POOL_ID: "us-east-1_SyntheticPool",
  COGNITO_CLIENT_ID: "syntheticclientid",
  COGNITO_CLIENT_SECRET: "synthetic-secret",
};
const validInput = {
  fullName: "  Sample Patient  ",
  email: "  Patient@Example.TEST  ",
  password: "  Sample!23  ",
  confirmPassword: "  Sample!23  ",
};
const registration = registrationSchema.parse(validInput);
const expectedHash = "FKkVOYCZuvMklqCOa74z6+dX7k+esC0oyd7uvnv7PVU=";
const privateErrorMessage = "Provider response with internal request details";

function formDataFor(input: Record<string, string>) {
  const data = new FormData();
  for (const [name, value] of Object.entries(input)) data.append(name, value);
  return data;
}

test("accepts valid registration input and trims the full name", () => {
  assert.equal(registration.fullName, "Sample Patient");
});

test("normalizes email and preserves the password exactly", () => {
  assert.equal(registration.email, "patient@example.test");
  assert.equal(registration.password, validInput.password);
});

for (const [description, fields, expectedField] of [
  ["invalid email", { email: "invalid-email" }, "email"],
  ["empty name", { fullName: "" }, "fullName"],
  ["whitespace-only name", { fullName: "   " }, "fullName"],
  ["name over 150 characters", { fullName: "x".repeat(151) }, "fullName"],
  ["short password", { password: "Aa1!", confirmPassword: "Aa1!" }, "password"],
  [
    "password missing uppercase",
    { password: "sample!23", confirmPassword: "sample!23" },
    "password",
  ],
  [
    "password missing lowercase",
    { password: "SAMPLE!23", confirmPassword: "SAMPLE!23" },
    "password",
  ],
  [
    "password missing a number",
    { password: "Sample!XX", confirmPassword: "Sample!XX" },
    "password",
  ],
  [
    "password missing a special character",
    { password: "Sample 23", confirmPassword: "Sample 23" },
    "password",
  ],
  ["password mismatch", { confirmPassword: "Different!12" }, "confirmPassword"],
] as const) {
  test(`rejects ${description} with an error on ${expectedField}`, () => {
    const result = registrationSchema.safeParse({ ...validInput, ...fields });
    assert.equal(result.success, false);
    if (result.success) return;
    assert.ok(
      result.error.issues.some(({ path }) => path[0] === expectedField),
    );
  });
}

test("the schema rejects submitted roles", () => {
  assert.equal(
    registrationSchema.safeParse({ ...validInput, role: "ADMIN" }).success,
    false,
  );
});

test("the action rejects role injection without reflecting unknown keys or values", async () => {
  const result = await submitRegistration(
    { status: "idle" },
    formDataFor({ ...validInput, role: "ADMIN", unexpectedKey: "private" }),
  );
  assert.deepEqual(result, {
    status: "error",
    message: "This form could not be submitted. Reload the page and try again.",
  });
});

test("the action rejects repeated fields", async () => {
  const data = formDataFor(validInput);
  data.append("email", "second@example.test");
  const result = await submitRegistration({ status: "idle" }, data);
  assert.deepEqual(result, {
    status: "error",
    message: "This form could not be submitted. Reload the page and try again.",
  });
});

test("the action understands Next.js form metadata and returns safe field errors", async () => {
  const data = formDataFor({
    ...validInput,
    email: "invalid-email",
    $ACTION_REF_1: "",
    "$ACTION_1:0": '{"id":"reference","bound":null}',
    $ACTION_KEY: "state-key",
  });
  const result = await submitRegistration({ status: "idle" }, data);

  assert.deepEqual(result, {
    status: "error",
    message: "Check the highlighted fields and try again.",
    fieldErrors: { email: ["Enter a valid email address."] },
  });
});

test("the action sends a valid signup and returns only the email verification state", async () => {
  const previousCalls = signup.mock.callCount();
  const data = formDataFor({ ...validInput, $ACTION_KEY: "state-key" });
  const result = await submitRegistration({ status: "idle" }, data);

  assert.deepEqual(result, { status: "check-email" });
  assert.equal(signup.mock.callCount(), previousCalls + 1);
});

test("the action gives the same response after a delivery failure and a duplicate signup", async () => {
  const data = formDataFor(validInput);
  for (const ErrorType of [
    CodeDeliveryFailureException,
    UsernameExistsException,
  ]) {
    signup.mock.mockImplementationOnce(async () => {
      throw new ErrorType({ $metadata: {}, message: privateErrorMessage });
    });
    const result = await submitRegistration({ status: "idle" }, data);
    assert.deepEqual(result, { status: "check-email" });
  }
});

test("computes the expected Base64 HMAC-SHA256 using the client secret", () => {
  assert.equal(
    createCognitoSecretHash(
      registration.email,
      syntheticConfig.COGNITO_CLIENT_ID,
      syntheticConfig.COGNITO_CLIENT_SECRET,
    ),
    expectedHash,
  );
});

test("maps valid Cognito configuration to server settings", () => {
  assert.deepEqual(parseCognitoConfig(syntheticConfig), {
    region: syntheticConfig.AWS_REGION,
    userPoolId: syntheticConfig.COGNITO_USER_POOL_ID,
    clientId: syntheticConfig.COGNITO_CLIENT_ID,
    clientSecret: syntheticConfig.COGNITO_CLIENT_SECRET,
  });
});

test("rejects missing, blank or mismatched configuration", () => {
  for (const variable of Object.keys(syntheticConfig)) {
    assert.equal(
      parseCognitoConfig({ ...syntheticConfig, [variable]: undefined }),
      null,
    );
    assert.equal(
      parseCognitoConfig({ ...syntheticConfig, [variable]: " " }),
      null,
    );
  }
  assert.equal(
    parseCognitoConfig({ ...syntheticConfig, AWS_REGION: "us-west-2" }),
    null,
  );
});

test("unconfirmed signup sends only the required Cognito fields", async () => {
  const config = parseCognitoConfig(syntheticConfig);
  assert.ok(config);
  let calls = 0;
  let sentCommand: SignUpCommand | undefined;
  const outcome = await registerPatient(registration, () => ({
    config,
    client: {
      async send(command) {
        calls += 1;
        sentCommand = command;
        return { UserConfirmed: false };
      },
    },
  }));

  assert.equal(outcome, "check-email");
  assert.equal(calls, 1);
  assert.ok(sentCommand instanceof SignUpCommand);
  assert.deepEqual(sentCommand.input, {
    ClientId: syntheticConfig.COGNITO_CLIENT_ID,
    SecretHash: expectedHash,
    Username: "patient@example.test",
    Password: validInput.password,
    UserAttributes: [
      { Name: "email", Value: "patient@example.test" },
      { Name: "name", Value: "Sample Patient" },
      { Name: "custom:dms_public_signup", Value: "v1" },
    ],
  });
});

test("reports already confirmed signup without returning provider response data", async () => {
  const config = parseCognitoConfig(syntheticConfig);
  assert.ok(config);
  const providerResponse = {
    UserConfirmed: true,
    UserSub: "synthetic-user-id",
    Session: "synthetic-private-session",
  };
  const outcome = await registerPatient(registration, () => ({
    config,
    client: { send: async () => providerResponse },
  }));

  assert.equal(outcome, "confirmed");
});

const awsErrorOptions = { $metadata: {}, message: privateErrorMessage };

for (const [description, error, expected] of [
  [
    "duplicate username",
    new UsernameExistsException(awsErrorOptions),
    "check-email",
  ],
  [
    "delivery failure",
    new CodeDeliveryFailureException(awsErrorOptions),
    "check-email",
  ],
  [
    "delivery quota",
    new LimitExceededException(awsErrorOptions),
    "check-email",
  ],
  [
    "invalid password",
    new InvalidPasswordException(awsErrorOptions),
    "invalid-password",
  ],
  [
    "invalid parameters",
    new InvalidParameterException(awsErrorOptions),
    "invalid-parameters",
  ],
  [
    "request rate limit",
    new TooManyRequestsException(awsErrorOptions),
    "rate-limited",
  ],
  [
    "unexpected AWS error",
    new InternalErrorException(awsErrorOptions),
    "unavailable",
  ],
  ["unexpected runtime error", new Error(privateErrorMessage), "unavailable"],
] as const) {
  test(`handles ${description} without leaking provider error details`, async () => {
    const config = parseCognitoConfig(syntheticConfig);
    assert.ok(config);
    let calls = 0;
    const outcome = await registerPatient(registration, () => ({
      config,
      client: {
        async send() {
          calls += 1;
          throw error;
        },
      },
    }));

    assert.equal(outcome, expected);
    assert.equal(calls, 1);
  });
}

test("returns a safe result when configuration is missing", async () => {
  assert.equal(await registerPatient(registration, () => null), "unavailable");
});
