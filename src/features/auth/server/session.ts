import "server-only";

import { cookies } from "next/headers";
import { cache } from "react";
import {
  getDashboardPath,
  isApplicationRole,
} from "@/features/authorization/role-policy";
import {
  getActiveApplicationUser,
  synchronizeUser,
} from "@/features/users/server/user-synchronization";
import {
  type AuthenticatedIdentity,
  verifyCognitoTokens,
} from "@/server/auth/cognito-tokens";
import { readSessionKey } from "@/server/config/session-config";
import type { LoginInput } from "../schemas/login-schema";
import {
  authenticateWithPassword,
  renewCognitoTokens,
  revokeCognitoToken,
} from "./cognito-authentication";
import {
  clearSessionCookies,
  epochSeconds,
  REFRESH_LIFETIME,
  readSessionCookies,
  readSessionMetadata,
  setSessionCookies,
} from "./session-cookies";

async function inspectSession(store: Awaited<ReturnType<typeof cookies>>) {
  const { access, id, refresh, session } = readSessionCookies(store);
  if (!session || !refresh) return { status: "signed-out" } as const;
  const key = readSessionKey();
  if (!key) return { status: "unavailable" } as const;
  const metadata = readSessionMetadata({ access, id, refresh, session }, key);
  if (!metadata) return { status: "signed-out" } as const;

  if (access && id) {
    const verified = await verifyCognitoTokens(access, id);
    switch (verified.status) {
      case "verified":
        return verified.identity.sub === metadata.sub
          ? authorizeSession(verified.identity)
          : ({ status: "signed-out" } as const);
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

async function authorizeSession(identity: AuthenticatedIdentity) {
  const account = await getActiveApplicationUser(identity);
  if (account.status !== "active") return { status: account.status } as const;
  if (!isApplicationRole(account.user.role))
    return { status: "unsupported-role" } as const;
  return { status: "authenticated", identity, user: account.user } as const;
}

type Session =
  | Awaited<ReturnType<typeof authorizeSession>>
  | { status: "renewable" | "signed-out" | "unavailable" };

export const getSession = cache(async (): Promise<Session> => {
  const session = await inspectSession(await cookies());
  if (session.status === "authenticated") return session;
  return { status: session.status };
});

export async function startSession(credentials: LoginInput) {
  const key = readSessionKey();
  if (!key) return { status: "unavailable" } as const;
  const refreshExpiresAt = epochSeconds() + REFRESH_LIFETIME;
  const outcome = await authenticateWithPassword(credentials);
  if (outcome.status !== "authenticated") return { status: outcome.status };

  const verified = await verifyCognitoTokens(
    outcome.tokens.accessToken,
    outcome.tokens.idToken,
  );
  if (verified.status === "unverified-email")
    return { status: "verify-email" } as const;
  if (verified.status !== "verified") return { status: "unavailable" } as const;

  const account = await synchronizeUser(verified.identity);
  if (account.status !== "active") {
    await revokeCognitoToken(outcome.tokens.refreshToken);
    return { status: account.status };
  }

  const dashboardPath = getDashboardPath(account.user.role);
  if (!dashboardPath) {
    await revokeCognitoToken(outcome.tokens.refreshToken);
    return { status: "unsupported-role" } as const;
  }
  const written = setSessionCookies(
    await cookies(),
    outcome.tokens,
    verified,
    refreshExpiresAt,
    key,
  );
  return written
    ? ({ status: "authenticated", dashboardPath } as const)
    : ({ status: "unavailable" } as const);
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
        const account = await authorizeSession(verified.identity);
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
    clearSessionCookies(store);
  }
}
