import { reportServerError } from "@/server/report-server-error";
import "server-only";

import {
  CodeDeliveryFailureException,
  CodeMismatchException,
  ConfirmForgotPasswordCommand,
  ExpiredCodeException,
  ForgotPasswordCommand,
  InvalidParameterException,
  InvalidPasswordException,
  LimitExceededException,
  NotAuthorizedException,
  PasswordHistoryPolicyViolationException,
  TooManyFailedAttemptsException,
  TooManyRequestsException,
  UserNotFoundException,
} from "@aws-sdk/client-cognito-identity-provider";
import { createCognitoSecretHash } from "@/server/auth/cognito-secret-hash";
import { getCognitoConnection } from "@/server/aws/cognito-client";
import type {
  ForgotPasswordInput,
  ResetPasswordInput,
} from "../schemas/password-recovery-schema";

type RecoveryConfig = { clientId: string; clientSecret: string };

function commandInput(
  email: string,
  { clientId, clientSecret }: RecoveryConfig,
) {
  return {
    ClientId: clientId,
    Username: email,
    SecretHash: createCognitoSecretHash(email, clientId, clientSecret),
  };
}

export async function requestPasswordRecovery({ email }: ForgotPasswordInput) {
  try {
    const connection = getCognitoConnection();
    if (!connection) return "unconfigured";

    await connection.client.send(
      new ForgotPasswordCommand(commandInput(email, connection.config)),
    );
    return "accepted";
  } catch (error) {
    // Eligibility, delivery and throttling can depend on the account.
    if (
      error instanceof UserNotFoundException ||
      error instanceof NotAuthorizedException ||
      error instanceof InvalidParameterException ||
      error instanceof CodeDeliveryFailureException ||
      error instanceof LimitExceededException ||
      error instanceof TooManyRequestsException
    ) {
      return "accepted";
    }
    // Delivery infrastructure can fail only after Cognito has resolved an account.
    reportServerError("Request password reset failed", error);
    return "provider-unavailable";
  }
}

export async function confirmPasswordRecovery({
  email,
  code,
  password,
}: Pick<ResetPasswordInput, "email" | "code" | "password">) {
  try {
    const connection = getCognitoConnection();
    if (!connection) return "unavailable";

    await connection.client.send(
      new ConfirmForgotPasswordCommand({
        ...commandInput(email, connection.config),
        ConfirmationCode: code,
        Password: password,
      }),
    );
    return "reset";
  } catch (error) {
    if (error instanceof ExpiredCodeException) return "expired-code";
    if (error instanceof InvalidPasswordException) return "invalid-password";
    if (error instanceof PasswordHistoryPolicyViolationException)
      return "password-reused";
    if (
      error instanceof CodeMismatchException ||
      error instanceof UserNotFoundException ||
      error instanceof NotAuthorizedException ||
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
    reportServerError("Complete password reset failed", error);
    return "unavailable";
  }
}
