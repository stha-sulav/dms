import "server-only";

import {
  InitiateAuthCommand,
  type InitiateAuthCommandOutput,
  InternalErrorException,
  InvalidParameterException,
  NotAuthorizedException,
  PasswordResetRequiredException,
  RevokeTokenCommand,
  TooManyRequestsException,
  UserNotConfirmedException,
  UserNotFoundException,
} from "@aws-sdk/client-cognito-identity-provider";
import type { LoginInput } from "@/features/auth/schemas/login-schema";
import { createCognitoSecretHash } from "@/server/auth/cognito-secret-hash";
import { getCognitoConnection } from "@/server/aws/cognito-client";

type AuthRequest =
  | { flow: "USER_PASSWORD_AUTH"; credentials: LoginInput }
  | { flow: "REFRESH_TOKEN_AUTH"; sub: string; refreshToken: string };

const AUTH_TIMEOUT_MS = 10_000;
const REVOCATION_TIMEOUT_MS = 5_000;

export type SessionTokens = {
  accessToken: string;
  idToken: string;
  refreshToken: string;
};

type AuthOutcome =
  | { status: "authenticated"; tokens: SessionTokens }
  | {
      status:
        | "invalid-credentials"
        | "verify-email"
        | "password-reset-required"
        | "unsupported-challenge"
        | "rate-limited"
        | "invalid-parameters"
        | "invalid-response"
        | "unavailable";
    };

function parseResponse(
  response: InitiateAuthCommandOutput,
  previousRefreshToken?: string,
): AuthOutcome {
  // Any challenge, including NEW_PASSWORD_REQUIRED and MFA, leaves auth incomplete.
  if (response?.ChallengeName || response?.Session)
    return { status: "unsupported-challenge" };
  const result = response?.AuthenticationResult;
  const refreshToken = result?.RefreshToken ?? previousRefreshToken;
  if (
    typeof result?.AccessToken !== "string" ||
    !result.AccessToken ||
    typeof result.IdToken !== "string" ||
    !result.IdToken ||
    typeof refreshToken !== "string" ||
    !/^[\x21-\x7e]+$/.test(refreshToken)
  )
    return { status: "invalid-response" };

  return {
    status: "authenticated",
    tokens: {
      accessToken: result.AccessToken,
      idToken: result.IdToken,
      refreshToken,
    },
  };
}

async function initiateAuthentication(
  request: AuthRequest,
): Promise<AuthOutcome> {
  const isLogin = request.flow === "USER_PASSWORD_AUTH";
  try {
    const connection = getCognitoConnection();
    if (!connection) return { status: "unavailable" };

    const { client, config } = connection;
    const secretHash = createCognitoSecretHash(
      isLogin ? request.credentials.email : request.sub,
      config.clientId,
      config.clientSecret,
    );
    const response = await client.send(
      new InitiateAuthCommand({
        ClientId: config.clientId,
        AuthFlow: request.flow,
        AuthParameters: isLogin
          ? {
              USERNAME: request.credentials.email,
              PASSWORD: request.credentials.password,
              SECRET_HASH: secretHash,
            }
          : { REFRESH_TOKEN: request.refreshToken, SECRET_HASH: secretHash },
      }),
      { abortSignal: AbortSignal.timeout(AUTH_TIMEOUT_MS) },
    );
    return parseResponse(response, isLogin ? undefined : request.refreshToken);
  } catch (error) {
    if (
      error instanceof NotAuthorizedException ||
      error instanceof UserNotFoundException
    )
      return { status: "invalid-credentials" };
    if (error instanceof UserNotConfirmedException)
      return { status: "verify-email" };
    if (error instanceof PasswordResetRequiredException)
      return { status: "password-reset-required" };
    if (error instanceof TooManyRequestsException)
      return { status: "rate-limited" };
    if (error instanceof InvalidParameterException)
      return { status: "invalid-parameters" };
    if (error instanceof InternalErrorException)
      return { status: "unavailable" };
    return { status: "unavailable" };
  }
}

export function authenticateWithPassword(credentials: LoginInput) {
  return initiateAuthentication({ flow: "USER_PASSWORD_AUTH", credentials });
}

export function renewCognitoTokens(sub: string, refreshToken: string) {
  return initiateAuthentication({
    flow: "REFRESH_TOKEN_AUTH",
    sub,
    refreshToken,
  });
}

export async function revokeCognitoToken(refreshToken: string) {
  try {
    const connection = getCognitoConnection();
    if (!connection) return "unavailable";
    const { client, config } = connection;
    await client.send(
      new RevokeTokenCommand({
        Token: refreshToken,
        ClientId: config.clientId,
        ClientSecret: config.clientSecret,
      }),
      { abortSignal: AbortSignal.timeout(REVOCATION_TIMEOUT_MS) },
    );
    return "revoked";
  } catch {
    return "unavailable";
  }
}
