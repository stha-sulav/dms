import "server-only";

import { DrizzleQueryError } from "drizzle-orm";
import { emailSchema } from "@/features/auth/schemas/email-schema";
import type { AuthenticatedIdentity } from "@/server/auth/cognito-tokens";
import {
  type ApplicationUser,
  findUserByCognitoSub,
  withUserSynchronization,
} from "./user-repository";

const COGNITO_SUB =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX_FULL_NAME_LENGTH = 150;
const MAX_SYNC_ATTEMPTS = 3;

type ActiveAccount = { status: "active"; user: ApplicationUser };
type AccountFailure = {
  status: "missing-user" | "inactive" | "suspended" | "unsupported-status";
};
type DatabaseFailure = { status: "database-unavailable" | "database-error" };
type IdentityFailure = {
  status: "invalid-identity" | "unverified-email" | "identity-conflict";
};
type SynchronizationResult =
  | ActiveAccount
  | AccountFailure
  | DatabaseFailure
  | IdentityFailure;

function checkAccount(
  user: ApplicationUser | undefined,
): ActiveAccount | AccountFailure {
  if (!user) return { status: "missing-user" };
  switch (user.status) {
    case "ACTIVE":
      return { status: "active", user };
    case "INACTIVE":
      return { status: "inactive" };
    case "SUSPENDED":
      return { status: "suspended" };
    default:
      return { status: "unsupported-status" };
  }
}

function postgresError(error: unknown) {
  const cause: unknown =
    error instanceof DrizzleQueryError ? error.cause : error;
  const code =
    typeof cause === "object" &&
    cause !== null &&
    "code" in cause &&
    typeof cause.code === "string"
      ? cause.code
      : undefined;
  const constraint =
    typeof cause === "object" && cause !== null && "constraint" in cause
      ? cause.constraint
      : undefined;
  return {
    code,
    constraint,
    message: cause instanceof Error ? cause.message : undefined,
  };
}

function databaseFailure(error: unknown): DatabaseFailure {
  const { code, message } = postgresError(error);
  if (
    code?.startsWith("08") ||
    (code &&
      /^(40[0-9A-Z]{3}|53300|55P03|57014|57P0[123]|ECONNREFUSED|ECONNRESET|EHOSTUNREACH|ENETUNREACH|ENOTFOUND|EPIPE|ETIMEDOUT|EAI_AGAIN)$/.test(
        code,
      )) ||
    (message &&
      /^(timeout exceeded when trying to connect|Connection terminated unexpectedly|Connection terminated due to connection timeout|Query read timeout)$/.test(
        message,
      ))
  )
    return { status: "database-unavailable" };
  return { status: "database-error" };
}

export async function getActiveApplicationUser(
  identity: AuthenticatedIdentity,
) {
  if (!COGNITO_SUB.test(identity.sub))
    return { status: "invalid-identity" } as const;
  try {
    return checkAccount(await findUserByCognitoSub(identity.sub.toLowerCase()));
  } catch (error) {
    return databaseFailure(error);
  }
}

export async function synchronizeUser(
  identity: AuthenticatedIdentity,
): Promise<SynchronizationResult> {
  if (identity.emailVerified !== true) return { status: "unverified-email" };
  const email = emailSchema.safeParse(identity.email);
  const fullName = identity.name?.trim();
  if (
    !COGNITO_SUB.test(identity.sub) ||
    !email.success ||
    (fullName &&
      (Array.from(fullName).length > MAX_FULL_NAME_LENGTH ||
        fullName.includes("\0")))
  )
    return { status: "invalid-identity" };
  const sub = identity.sub.toLowerCase();

  for (let attempt = 0; attempt < MAX_SYNC_ATTEMPTS; attempt++) {
    try {
      const result = await withUserSynchronization(
        async (queries): Promise<SynchronizationResult | "retry"> => {
          const existing = await queries.lockUserByCognitoSub(sub);
          if (existing) {
            const account = checkAccount(existing);
            if (
              account.status !== "active" ||
              existing.email.toLowerCase() === email.data
            )
              return account;
          }

          const owner = await queries.findEmailOwner(email.data);
          if (owner && owner !== sub) return { status: "identity-conflict" };

          if (existing)
            return checkAccount(await queries.updateEmail(sub, email.data));
          // A concurrent insert may have committed after our subject lookup.
          if (owner === sub) return "retry";
          if (!fullName) return { status: "invalid-identity" };
          const created = await queries.createPublicPatient({
            cognitoSub: sub,
            email: email.data,
            fullName,
          });
          return created ? checkAccount(created) : "retry";
        },
      );
      if (result !== "retry") return result;
    } catch (error) {
      // Drizzle has already rolled back before a new attempt starts.
      const { code, constraint } = postgresError(error);
      if (code === "23505" && constraint === "uq_users_email")
        return { status: "identity-conflict" };
      if (
        code === "40001" ||
        code === "40P01" ||
        (code === "23505" && constraint === "users_cognito_sub_unique")
      )
        continue;
      return databaseFailure(error);
    }
  }
  return { status: "database-unavailable" };
}
