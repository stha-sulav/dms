import "server-only";

import { io } from "next/cache";
import { cookies } from "next/headers";
import { after } from "next/server";
import { cache } from "react";
import { professionalProvisioningEnabled } from "@/features/admin-users/server/professional-provisioning";
import {
  getDashboardPath,
  hasPermission,
} from "@/features/authorization/role-policy";
import { completeNotificationOnboarding } from "@/features/notifications/server/notification-capture";
import { synchronizeCognitoName } from "@/features/users/server/cognito-name-projection";
import { readCognitoProfile } from "@/features/users/server/cognito-profile";
import {
  getApplicationProfile,
  synchronizeUser,
} from "@/features/users/server/user-synchronization";
import {
  type VerifiedTokens,
  verifyCognitoTokens,
} from "@/server/auth/cognito-tokens";
import { cognitoProfileEnabled } from "@/server/config/profile-config";
import { readSessionKey } from "@/server/config/session-config";
import type { LoginInput } from "../schemas/login-schema";
import type { PasswordChallengeInput } from "../schemas/password-challenge-schema";
import {
  checkCognitoAccess,
  checkCognitoAccountEnabled,
} from "./cognito-access";
import {
  authenticateWithPassword,
  type PasswordChallenge,
  renewCognitoTokens,
  respondToPasswordChallenge,
  revokeCognitoToken,
  type SessionTokens,
} from "./cognito-authentication";
import {
  beginPasswordChallenge,
  discardPasswordChallenge,
} from "./password-challenge-state";
import {
  beginProfessionalEmailVerification,
  manageProfessionalVerification,
} from "./professional-email-verification";
import {
  clearSessionCookies,
  epochSeconds,
  REFRESH_LIFETIME,
  readSessionCookies,
  readSessionMetadata,
  setSessionCookies,
} from "./session-cookies";

function reportSignInFailure(
  stage: string,
  status = "unavailable",
  code?: string,
) {
  if (process.env.NODE_ENV === "development")
    console.warn("Sign-in diagnostic", {
      stage,
      status,
      ...(code ? { code } : {}),
    });
}

async function inspectSession(
  store: Awaited<ReturnType<typeof cookies>>,
  options?: {
    freshAccount?: { requireVerifiedEmail?: boolean };
    recoverName?: boolean;
  },
) {
  const { access, id, refresh, session } = readSessionCookies(store);
  if (!session || !refresh) return { status: "signed-out" } as const;
  const key = readSessionKey();
  if (!key) return { status: "unavailable" } as const;
  // Runtime prefetch can read cookies. Session expiry and Cognito checks
  // must wait for the request's dynamic render.
  await io();
  const metadata = readSessionMetadata({ access, id, refresh, session }, key);
  if (!metadata) return { status: "signed-out" } as const;

  if (access && id) {
    const verified = await verifyCognitoTokens(access, id);
    switch (verified.status) {
      case "verified": {
        if (verified.identity.sub !== metadata.sub)
          return { status: "signed-out" } as const;
        const authorized = await authorizeSession(verified, access, {
          recoverName: options?.recoverName,
        });
        if (authorized.status === "token-rejected")
          return { status: "signed-out" } as const;
        if (authorized.status === "stale-role") break;
        if (options?.freshAccount && authorized.status === "authenticated") {
          const enabled = await checkCognitoAccountEnabled(
            verified,
            options.freshAccount,
          );
          if (enabled.status === "unavailable")
            return { status: "unavailable" } as const;
          if (enabled.status !== "enabled")
            return { status: "denied" } as const;
        }
        if (authorized.status !== "authenticated") return authorized;
        scheduleNotificationOnboarding(authorized, verified.username);
        return { ...authorized, accessToken: access, verified };
      }
      case "expired":
        break;
      case "unavailable":
        return { status: "unavailable" } as const;
      default:
        return { status: "signed-out" } as const;
    }
  }
  return { status: "renewable", key, refresh, metadata } as const;
}

async function authorizeSession(
  verified: VerifiedTokens,
  accessToken: string,
  {
    newProfile,
    recoverName = true,
  }: {
    newProfile?: { timezone?: string };
    recoverName?: boolean;
  } = {},
) {
  const access = await checkCognitoAccess(verified, accessToken);
  if (access.status === "unavailable") {
    if (newProfile)
      reportSignInFailure(access.operation, access.status, access.code);
    return { status: access.status } as const;
  }
  if (access.status !== "allowed") return access;
  const profile = readCognitoProfile(access.account.attributes);
  const useCognito = cognitoProfileEnabled();
  const identity = useCognito
    ? { ...verified.identity, name: profile.name, birthdate: profile.birthdate }
    : profile.birthdate && access.role === "PATIENT"
      ? { ...verified.identity, birthdate: profile.birthdate }
      : verified.identity;
  const account = newProfile
    ? await synchronizeUser(identity, access.role, newProfile.timezone)
    : await getApplicationProfile(identity);
  if (account.status !== "found") {
    if (
      newProfile &&
      (account.status === "database-unavailable" ||
        account.status === "database-error")
    )
      reportSignInFailure("PostgreSQL profile synchronization", account.status);
    return { status: account.status } as const;
  }
  const user = useCognito
    ? {
        ...account.user,
        fullName: profile.name ?? "",
        timezone: profile.zoneinfo ?? "UTC",
        photoObjectKey: null,
      }
    : account.user;
  if (
    recoverName &&
    useCognito &&
    profile.name &&
    profile.name !== account.user.fullName
  ) {
    await synchronizeCognitoName(user.id, verified, accessToken, {
      kind: "session",
    });
  }
  const details: { cognitoProfile?: typeof profile & { usesSmsMfa: boolean } } =
    useCognito
      ? {
          cognitoProfile: { ...profile, usesSmsMfa: access.account.usesSmsMfa },
        }
      : {};
  return {
    status: "authenticated",
    identity,
    user,
    role: access.role,
    ...details,
  } as const;
}

type Session =
  | Awaited<ReturnType<typeof authorizeSession>>
  | { status: "renewable" | "signed-out" | "unavailable" };

function scheduleNotificationOnboarding(
  account: Extract<Session, { status: "authenticated" }>,
  username: string,
) {
  const cutover = account.user.notificationOnboardingCutover;
  if (!cutover || account.role === "ADMIN" || !account.identity.emailVerified)
    return;
  try {
    const occurredAt = new Date();
    after(() =>
      completeNotificationOnboarding({
        userId: account.user.id,
        sub: account.identity.sub,
        name: account.user.fullName,
        role: account.role,
        username,
        cutover,
        occurredAt,
      }),
    );
  } catch {
    console.warn("Notification onboarding capture deferred");
  }
}

export const getSession = cache(async (): Promise<Session> => {
  const session = await inspectSession(await cookies());
  if (session.status === "authenticated") {
    const {
      accessToken: _accessToken,
      verified: _verified,
      ...publicSession
    } = session;
    return publicSession;
  }
  return { status: session.status };
});

export async function getFreshEnabledSession(
  options: { requireVerifiedEmail?: boolean } = {},
): Promise<Session> {
  const session = await inspectSession(await cookies(), {
    freshAccount: options,
  });
  if (session.status === "authenticated") {
    const {
      accessToken: _accessToken,
      verified: _verified,
      ...publicSession
    } = session;
    return publicSession;
  }
  return { status: session.status };
}

export async function getPatientReportSession(expectedUserId: string) {
  const session = await getPatientReportAccess();
  if (session.status !== "allowed" || session.userId !== expectedUserId)
    return null;
  return { userId: session.userId, accessToken: session.accessToken };
}

export async function getPatientReportAccess() {
  const session = await inspectSession(await cookies(), { freshAccount: {} });
  if (session.status === "signed-out")
    return { status: "unauthenticated" } as const;
  if (session.status === "renewable") return { status: "renewable" } as const;
  if (
    session.status === "unavailable" ||
    session.status === "database-unavailable" ||
    session.status === "database-error"
  )
    return { status: "unavailable" } as const;
  if (session.status !== "authenticated")
    return { status: "forbidden" } as const;
  if (
    session.role !== "PATIENT" ||
    !hasPermission(session.role, "glucose:manage-own")
  )
    return {
      status: "forbidden",
      dashboardPath: getDashboardPath(session.role),
    } as const;
  return {
    status: "allowed",
    userId: session.user.id,
    accessToken: session.accessToken,
  } as const;
}

export async function getCognitoProfileEditor(
  subject: string,
  options?: { recoverName?: boolean },
) {
  if (!cognitoProfileEnabled()) return undefined;
  const session = await inspectSession(await cookies(), options);
  if (
    session.status !== "authenticated" ||
    session.identity.sub !== subject ||
    !hasPermission(session.role, "profile:manage-own") ||
    !session.cognitoProfile
  )
    return undefined;
  return {
    token: session.accessToken,
    verified: session.verified,
    userId: session.user.id,
    role: session.role,
    profile: session.cognitoProfile,
  };
}

export async function startSession(credentials: LoginInput, timezone?: string) {
  const key = readSessionKey();
  if (!key) {
    reportSignInFailure("Session signing configuration");
    return { status: "unavailable" } as const;
  }
  const refreshExpiresAt = epochSeconds() + REFRESH_LIFETIME;
  const store = await cookies();
  discardPasswordChallenge(store);
  await manageProfessionalVerification(store, "cancel");
  const outcome = await authenticateWithPassword(credentials);
  if (outcome.status === "password-challenge") {
    if (beginPasswordChallenge(store, outcome.challenge))
      return { status: "password-challenge" } as const;
    reportSignInFailure("Password challenge setup");
    return { status: "unavailable" } as const;
  }
  if (outcome.status === "unavailable") reportSignInFailure("InitiateAuth");
  if (outcome.status !== "authenticated") return { status: outcome.status };

  return completeSignIn(outcome.tokens, store, key, refreshExpiresAt, {
    timezone,
  });
}

export async function completePasswordChallenge(
  challenge: PasswordChallenge,
  input: PasswordChallengeInput,
  store: Awaited<ReturnType<typeof cookies>>,
  timezone?: string,
) {
  const key = readSessionKey();
  if (!key) return { status: "unavailable" } as const;
  const refreshExpiresAt = epochSeconds() + REFRESH_LIFETIME;
  const outcome = await respondToPasswordChallenge(challenge, input);
  if (outcome.status !== "authenticated") return { status: outcome.status };

  return completeSignIn(outcome.tokens, store, key, refreshExpiresAt, {
    expectedUsername: challenge.username,
    timezone,
  });
}

async function completeSignIn(
  tokens: SessionTokens,
  store: Awaited<ReturnType<typeof cookies>>,
  key: Buffer,
  refreshExpiresAt: number,
  {
    expectedUsername,
    timezone,
  }: { expectedUsername?: string; timezone?: string },
) {
  const verified = await verifyCognitoTokens(
    tokens.accessToken,
    tokens.idToken,
    professionalProvisioningEnabled(),
  );
  if (verified.status === "professional-email-candidate") {
    if (
      (expectedUsername === undefined ||
        expectedUsername === verified.username) &&
      (await beginProfessionalEmailVerification(store, verified, tokens))
    )
      return { status: "professional-verification" } as const;
    await revokeCognitoToken(tokens.refreshToken);
    return { status: "unverified-email" } as const;
  }
  if (verified.status === "unverified-email") {
    await revokeCognitoToken(tokens.refreshToken);
    return { status: "unverified-email" } as const;
  }
  if (verified.status !== "verified") {
    reportSignInFailure("Cognito token verification", verified.status);
    return { status: "unavailable" } as const;
  }

  if (expectedUsername !== undefined) {
    const state =
      verified.username === expectedUsername
        ? await checkCognitoAccountEnabled(verified)
        : ({ status: "denied" } as const);
    if (state.status !== "enabled") {
      if (state.status === "unavailable")
        reportSignInFailure("AdminGetUser", state.status, state.code);
      await revokeCognitoToken(tokens.refreshToken);
      return { status: state.status };
    }
  }

  const account = await authorizeSession(verified, tokens.accessToken, {
    newProfile: { timezone },
  });
  if (account.status !== "authenticated") {
    await revokeCognitoToken(tokens.refreshToken);
    if (account.status === "denied" && account.reason === "conflicting-roles")
      return { status: account.reason } as const;
    return { status: account.status };
  }

  const dashboardPath = getDashboardPath(account.role);
  if (!dashboardPath) {
    await revokeCognitoToken(tokens.refreshToken);
    return { status: "unsupported-role" } as const;
  }
  try {
    if (setSessionCookies(store, tokens, verified, refreshExpiresAt, key)) {
      scheduleNotificationOnboarding(account, verified.username);
      return { status: "authenticated", dashboardPath } as const;
    }
  } catch {
    // If a write failed partway through, clear the partially written session.
    try {
      clearSessionCookies(store);
    } catch {
      // Revocation is still attempted if the response cannot write cookies.
    }
  }
  reportSignInFailure("Session cookie setup");
  await revokeCognitoToken(tokens.refreshToken);
  return { status: "unavailable" } as const;
}

export async function refreshSession() {
  const store = await cookies();
  const session = await inspectSession(store);
  if (session.status !== "renewable" && session.status !== "signed-out")
    return session.status;
  if (session.status === "renewable") {
    const { key, refresh, metadata } = session;
    const outcome = await renewCognitoTokens(metadata.sub, refresh);
    if (outcome.status === "unavailable" || outcome.status === "rate-limited")
      return "unavailable";
    if (outcome.status === "authenticated") {
      const { tokens } = outcome;
      const verified = await verifyCognitoTokens(
        tokens.accessToken,
        tokens.idToken,
      );
      if (verified.status === "unavailable") return "unavailable";
      if (
        verified.status === "verified" &&
        verified.identity.sub === metadata.sub
      ) {
        const account = await authorizeSession(verified, tokens.accessToken);
        if (account.status === "token-rejected") {
          clearSessionCookies(store);
          return "signed-out";
        }
        if (account.status !== "authenticated") return account.status;
        if (
          setSessionCookies(
            store,
            tokens,
            verified,
            metadata.refreshExpiresAt,
            key,
            refresh,
          )
        )
          return "authenticated";
      }
    }
  }
  clearSessionCookies(store);
  return "signed-out";
}

export async function endSession() {
  const store = await cookies();
  const { refresh } = readSessionCookies(store);
  try {
    if (refresh) await revokeCognitoToken(refresh);
  } finally {
    discardPasswordChallenge(store);
    await manageProfessionalVerification(store, "cancel");
    clearSessionCookies(store);
  }
}
