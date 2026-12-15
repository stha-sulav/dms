import "server-only";

import {
  AliasExistsException,
  CodeDeliveryFailureException,
  CodeMismatchException,
  ConfirmSignUpCommand,
  ExpiredCodeException,
  InvalidParameterException,
  LimitExceededException,
  NotAuthorizedException,
  ResendConfirmationCodeCommand,
  TooManyFailedAttemptsException,
  TooManyRequestsException,
  UserNotFoundException,
} from "@aws-sdk/client-cognito-identity-provider";
import type {
  EmailConfirmationInput,
  ResendConfirmationInput,
} from "@/features/auth/schemas/email-verification-schema";
import { createCognitoSecretHash } from "@/server/auth/cognito-secret-hash";
import { getCognitoConnection } from "@/server/aws/cognito-client";

type VerificationConfig = { clientId: string; clientSecret: string };

type CognitoVerificationConnection<Command> = {
  client: { send(command: Command): Promise<unknown> };
  config: VerificationConfig;
};

function verificationCommandInput(
  email: string,
  { clientId, clientSecret }: VerificationConfig,
) {
  return {
    ClientId: clientId,
    Username: email,
    SecretHash: createCognitoSecretHash(email, clientId, clientSecret),
  };
}

type ConfirmationOutcome =
  | "verified"
  | "invalid-code"
  | "expired-code"
  | "rate-limited"
  | "unavailable";

export async function confirmRegistration(
  { email, code }: EmailConfirmationInput,
  getConnection: () => CognitoVerificationConnection<ConfirmSignUpCommand> | null = getCognitoConnection,
  username = email,
): Promise<ConfirmationOutcome> {
  try {
    const connection = getConnection();
    if (!connection) return "unavailable";

    const { client, config } = connection;
    await client.send(
      new ConfirmSignUpCommand({
        ...verificationCommandInput(username, config),
        ConfirmationCode: code,
        ForceAliasCreation: false,
      }),
    );
    return "verified";
  } catch (error) {
    if (error instanceof ExpiredCodeException) return "expired-code";
    if (
      error instanceof CodeMismatchException ||
      error instanceof UserNotFoundException ||
      error instanceof NotAuthorizedException ||
      error instanceof AliasExistsException ||
      error instanceof InvalidParameterException
    ) {
      return "invalid-code";
    }
    if (
      error instanceof TooManyFailedAttemptsException ||
      error instanceof TooManyRequestsException ||
      error instanceof LimitExceededException
    ) {
      return "rate-limited";
    }
    return "unavailable";
  }
}

export async function resendConfirmationCode(
  { email }: ResendConfirmationInput,
  getConnection: () => CognitoVerificationConnection<ResendConfirmationCodeCommand> | null = getCognitoConnection,
): Promise<"accepted" | "unavailable"> {
  try {
    const connection = getConnection();
    if (!connection) return "unavailable";

    const { client, config } = connection;
    await client.send(
      new ResendConfirmationCodeCommand(
        verificationCommandInput(email, config),
      ),
    );
    return "accepted";
  } catch (error) {
    // Eligibility, delivery and quota outcomes share the same public response.
    if (
      error instanceof UserNotFoundException ||
      error instanceof NotAuthorizedException ||
      error instanceof CodeDeliveryFailureException ||
      error instanceof LimitExceededException ||
      error instanceof TooManyRequestsException ||
      error instanceof InvalidParameterException
    ) {
      return "accepted";
    }
    return "unavailable";
  }
}
