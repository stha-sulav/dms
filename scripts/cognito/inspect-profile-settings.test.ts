import assert from "node:assert/strict";
import { test } from "node:test";
import { summarizeProfileSettings } from "./inspect-profile-settings";

test("Cognito profile inspection prints only approved configuration fields", () => {
  const details = summarizeProfileSettings(
    {
      UserPoolClient: {
        ClientSecret: "synthetic-secret",
        ReadAttributes: ["name"],
      },
    },
    {
      UserPool: {
        SchemaAttributes: [
          { Name: "email", Required: true },
          { Name: "phone_number", Required: false },
        ],
        AliasAttributes: ["email"],
        UserAttributeUpdateSettings: {
          AttributesRequireVerificationBeforeUpdate: ["phone_number"],
        },
        Policies: { SignInPolicy: { AllowedFirstAuthFactors: ["PASSWORD"] } },
      },
    },
    {
      MfaConfiguration: "OPTIONAL",
      SmsMfaConfiguration: { SmsAuthenticationMessage: "synthetic-message" },
    },
  );
  assert.deepEqual(details.client, {
    readAttributes: ["name"],
    writeAttributes: null,
  });
  assert.deepEqual(details.pool.requiredAttributes, ["email"]);
  assert.deepEqual(details.pool.verificationRequiredBeforeUpdate, [
    "phone_number",
  ]);
  assert.deepEqual(details.pool.firstAuthFactors, ["PASSWORD"]);
  assert.deepEqual(details.mfa, { mode: "OPTIONAL", smsConfigured: true });
  assert.doesNotMatch(JSON.stringify(details), /synthetic-/);
});
