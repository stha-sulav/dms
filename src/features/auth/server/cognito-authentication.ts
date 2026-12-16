import "server-only";

import {
  InitiateAuthCommand,
  type InitiateAuthCommandOutput,
  InternalErrorException,
  InvalidParameterException,
  InvalidPasswordException,
  NotAuthorizedException,
  PasswordHistoryPolicyViolationException,
  PasswordResetRequiredException,
  RespondToAuthChallengeCommand,
  RevokeTokenCommand,
  TooManyRequestsException,
  UserNotConfirmedException,
  UserNotFoundException,
} from "@aws-sdk/client-cognito-identity-provider";
import { z } from "zod";
import type { LoginInput } from "@/features/auth/schemas/login-schema";
import { createCognitoSecretHash } from "@/server/auth/cognito-secret-hash";
import { getCognitoConnection } from "@/server/aws/cognito-client";
import { emailSchema } from "../schemas/email-schema";
import type { PasswordChallengeInput } from "../schemas/password-challenge-schema";
import { epochSeconds } from "./session-cookies";

type AuthRequest =
  | { flow: "USER_PASSWORD_AUTH"; credentials: LoginInput }
  | { flow: "REFRESH_TOKEN_AUTH"; sub: string; refreshToken: string };

const AUTH_TIMEOUT_MS = 10_000;
const REVOCATION_TIMEOUT_MS = 5_000;
// Cognito allows 3 to 15 minutes. Use the shortest supported duration.
const PASSWORD_CHALLENGE_LIFETIME = 180;

export type PasswordChallenge = {
  type: "NEW_PASSWORD_REQUIRED";
  session: string;
  username: string;
  email?: string;
  requiresFullName: boolean;
  hasUnsupportedRequiredAttributes: boolean;
  expiresAt: number;
};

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

function parsePasswordChallenge(
  { Session, ChallengeParameters }: InitiateAuthCommandOutput,
  startedAt: number,
) {
  const username =
    ChallengeParameters?.USER_ID_FOR_SRP ?? ChallengeParameters?.USERNAME;
  if (
    typeof Session !== "string" ||
    !/^\S{20,2048}$/.test(Session) ||
    typeof username !== "string" ||
    !/^[\p{L}\p{M}\p{S}\p{N}\p{P}]{1,128}$/u.test(username)
  )
    return { status: "unsupported-challenge" } as const;

  try {
    const requiredAttributes = z
      .array(z.string())
      .parse(JSON.parse(ChallengeParameters?.requiredAttributes ?? "[]"));

    const attributes = z
      .record(z.string(), z.unknown())
      .parse(JSON.parse(ChallengeParameters?.userAttributes ?? "{}"));
    const email = emailSchema.safeParse(attributes.email);
    const missingAttributes = requiredAttributes
      .map((attribute) => attribute.replace(/^userAttributes\./, ""))
      .filter((attribute) => {
        const current = attributes[attribute];
        return typeof current !== "string" || !current.trim();
      });
    return {
      status: "password-challenge",
      challenge: {
        type: "NEW_PASSWORD_REQUIRED",
        session: Session,
        username,
        requiresFullName: missingAttributes.includes("name"),
        hasUnsupportedRequiredAttributes: missingAttributes.some(
          (attribute) => attribute !== "name",
        ),
        ...(email.success ? { email: email.data } : {}),
        expiresAt: startedAt + PASSWORD_CHALLENGE_LIFETIME,
      } satisfies PasswordChallenge,
    } as const;
  } catch {
    return { status: "invalid-response" } as const;
  }
}

function parseResponse(
  response: InitiateAuthCommandOutput,
  previousRefreshToken?: string,
): AuthOutcome {
  // A challenge response is incomplete even if it contains tokens.
  if (
    response?.ChallengeName ||
    response?.Session ||
    response?.AvailableChallenges?.length
  )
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

async function initiateAuthentication(request: AuthRequest) {
  const startedAt = epochSeconds();
  const isLogin = request.flow === "USER_PASSWORD_AUTH";
  try {
    const connection = getCognitoConnection();
    if (!connection) return { status: "unavailable" } as const;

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
    if (isLogin && response?.ChallengeName === "NEW_PASSWORD_REQUIRED")
      return parsePasswordChallenge(response, startedAt);
    return parseResponse(response, isLogin ? undefined : request.refreshToken);
  } catch (error) {
    if (
      error instanceof NotAuthorizedException ||
      error instanceof UserNotFoundException
    )
      return { status: "invalid-credentials" } as const;
    if (error instanceof UserNotConfirmedException)
      return { status: "verify-email" } as const;
    if (error instanceof PasswordResetRequiredException)
      return { status: "password-reset-required" } as const;
    if (error instanceof TooManyRequestsException)
      return { status: "rate-limited" } as const;
    if (error instanceof InvalidParameterException)
      return { status: "invalid-parameters" } as const;
    if (error instanceof InternalErrorException)
      return { status: "unavailable" } as const;
    return { status: "unavailable" } as const;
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

export async function respondToPasswordChallenge(
  challenge: PasswordChallenge,
  { password, fullName }: PasswordChallengeInput,
) {
  if (challenge.expiresAt <= epochSeconds())
    return { status: "challenge-expired" } as const;
  try {
    const connection = getCognitoConnection();
    if (!connection) return { status: "unavailable" } as const;
    const { config, singleAttemptClient } = connection;
    const response = await singleAttemptClient.send(
      new RespondToAuthChallengeCommand({
        ClientId: config.clientId,
        ChallengeName: challenge.type,
        Session: challenge.session,
        ChallengeResponses: {
          USERNAME: challenge.username,
          NEW_PASSWORD: password,
          ...(challenge.requiresFullName && fullName
            ? { "userAttributes.name": fullName }
            : {}),
          SECRET_HASH: createCognitoSecretHash(
            challenge.username,
            config.clientId,
            config.clientSecret,
          ),
        },
      }),
      { abortSignal: AbortSignal.timeout(AUTH_TIMEOUT_MS) },
    );
    return parseResponse(response);
  } catch (error) {
    if (
      error instanceof InvalidPasswordException ||
      error instanceof PasswordHistoryPolicyViolationException
    )
      return { status: "password-rejected" } as const;
    if (error instanceof TooManyRequestsException)
      return { status: "rate-limited" } as const;
    if (
      error instanceof NotAuthorizedException ||
      error instanceof UserNotFoundException ||
      error instanceof InvalidParameterException
    )
      return { status: "challenge-rejected" } as const;
    return { status: "unavailable" } as const;
  }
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
