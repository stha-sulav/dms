import "server-only";

import { DrizzleQueryError } from "drizzle-orm";
import { emailSchema } from "@/features/auth/schemas/email-schema";
import type { ApplicationRole } from "@/features/authorization/role-policy";
import { onboardingCutover } from "@/features/notifications/server/notification-capture";
import type { AuthenticatedIdentity } from "@/server/auth/cognito-tokens";
import { validNamedTimezone } from "@/shared/lib/patient-date-time";
import {
  type ApplicationUser,
  findUserByCognitoSub,
  type UserSynchronizationQueries,
  withUserSynchronization,
} from "./user-repository";

const COGNITO_SUB =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX_FULL_NAME_LENGTH = 150;
const MAX_SYNC_ATTEMPTS = 3;

type ProfileResult = { status: "found"; user: ApplicationUser };
type MissingProfile = { status: "missing-user" };
type DatabaseFailure = { status: "database-unavailable" | "database-error" };
type IdentityFailure = {
  status: "invalid-identity" | "unverified-email";
};
type SynchronizationResult =
  | ProfileResult
  | MissingProfile
  | DatabaseFailure
  | IdentityFailure;

function profileResult(
  user: ApplicationUser | undefined,
): ProfileResult | MissingProfile {
  return user ? { status: "found", user } : { status: "missing-user" };
}

async function provisionProfile(
  queries: UserSynchronizationQueries,
  user: ApplicationUser | undefined,
  role: ApplicationRole,
) {
  if (user && role === "PATIENT") await queries.ensurePatientProfile(user.id);
  return profileResult(user);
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
  return {
    code,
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

export async function getApplicationProfile(identity: AuthenticatedIdentity) {
  if (!COGNITO_SUB.test(identity.sub))
    return { status: "invalid-identity" } as const;
  try {
    return profileResult(
      await findUserByCognitoSub(identity.sub.toLowerCase()),
    );
  } catch (error) {
    return databaseFailure(error);
  }
}

export async function synchronizeUser(
  identity: AuthenticatedIdentity,
  role: ApplicationRole,
  browserTimezone?: string,
): Promise<SynchronizationResult> {
  if (identity.emailVerified !== true) return { status: "unverified-email" };
  if (
    !COGNITO_SUB.test(identity.sub) ||
    !emailSchema.safeParse(identity.email).success
  )
    return { status: "invalid-identity" };
  const sub = identity.sub.toLowerCase();
  const fullName = identity.name?.trim();
  const timezone = validNamedTimezone(browserTimezone);
  const cutover = onboardingCutover(role);

  for (let attempt = 0; attempt < MAX_SYNC_ATTEMPTS; attempt++) {
    try {
      const result = await withUserSynchronization(
        async (queries): Promise<SynchronizationResult | "retry"> => {
          const existing = await queries.lockUserByCognitoSub(sub);
          if (existing) return provisionProfile(queries, existing, role);
          if (
            !fullName ||
            Array.from(fullName).length > MAX_FULL_NAME_LENGTH ||
            fullName.includes("\0")
          )
            return { status: "invalid-identity" };
          const created = await queries.createProfile({
            cognitoSub: sub,
            fullName,
            ...(timezone ? { timezone } : {}),
            ...(cutover && { notificationOnboardingCutover: cutover }),
          });
          return created ? provisionProfile(queries, created, role) : "retry";
        },
      );
      if (result !== "retry") return result;
    } catch (error) {
      // Drizzle has already rolled back before a new attempt starts.
      const { code } = postgresError(error);
      if (code === "40001" || code === "40P01") continue;
      return databaseFailure(error);
    }
  }
  return { status: "database-unavailable" };
}
