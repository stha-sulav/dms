import "server-only";

import {
  CodeDeliveryFailureException,
  InvalidParameterException,
  InvalidPasswordException,
  LimitExceededException,
  SignUpCommand,
  type SignUpCommandOutput,
  TooManyRequestsException,
  UsernameExistsException,
} from "@aws-sdk/client-cognito-identity-provider";
import type { RegistrationInput } from "@/features/auth/schemas/registration-schema";
import { createCognitoSecretHash } from "@/server/auth/cognito-secret-hash";
import { getCognitoConnection } from "@/server/aws/cognito-client";
import {
  PUBLIC_SIGNUP_ATTRIBUTE,
  provisionConfirmedPublicSignup,
} from "./public-patient-provisioning";

type CognitoSignupConnection = {
  client: {
    send(
      command: SignUpCommand,
    ): Promise<Partial<Pick<SignUpCommandOutput, "UserConfirmed" | "UserSub">>>;
  };
  config: { clientId: string; clientSecret: string };
};

type RegistrationOutcome =
  | "check-email"
  | "confirmed"
  | "ready"
  | "invalid-password"
  | "invalid-parameters"
  | "rate-limited"
  | "unavailable";

export async function registerPatient(
  { email, fullName, password }: Omit<RegistrationInput, "confirmPassword">,
  getConnection: () => CognitoSignupConnection | null = getCognitoConnection,
): Promise<RegistrationOutcome> {
  try {
    const connection = getConnection();
    if (!connection) return "unavailable";

    const { client, config } = connection;
    const response = await client.send(
      new SignUpCommand({
        ClientId: config.clientId,
        SecretHash: createCognitoSecretHash(
          email,
          config.clientId,
          config.clientSecret,
        ),
        Username: email,
        Password: password,
        UserAttributes: [
          { Name: "email", Value: email },
          { Name: "name", Value: fullName },
          PUBLIC_SIGNUP_ATTRIBUTE,
        ],
      }),
    );

    if (!response.UserConfirmed) return "check-email";
    if (
      response.UserSub &&
      (await provisionConfirmedPublicSignup(email, response.UserSub)) ===
        "ready"
    )
      return "ready";
    return "confirmed";
  } catch (error) {
    // Delivery errors can leave an unconfirmed account. A retry may see a duplicate.
    if (
      error instanceof UsernameExistsException ||
      error instanceof CodeDeliveryFailureException ||
      error instanceof LimitExceededException
    ) {
      return "check-email";
    }
    if (error instanceof InvalidPasswordException) return "invalid-password";
    if (error instanceof InvalidParameterException) return "invalid-parameters";
    if (error instanceof TooManyRequestsException) return "rate-limited";
    return "unavailable";
  }
}
