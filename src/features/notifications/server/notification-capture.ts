import "server-only";

import { AdminGetUserCommand } from "@aws-sdk/client-cognito-identity-provider";
import { sql } from "drizzle-orm";
import type { CareAssignment } from "@/db/schema/care-assignments";
import type { ApplicationRole } from "@/features/authorization/role-policy";
import { getCognitoConnection } from "@/server/aws/cognito-client";
import { wakeNotificationDispatcher } from "./notification-dispatcher";

export function onboardingCutover(role?: ApplicationRole) {
  if (
    process.env.DMS_NOTIFICATION_ONBOARDING_ENABLED !== "true" ||
    role === "ADMIN"
  )
    return undefined;
  const value = process.env.DMS_NOTIFICATION_ONBOARDING_CUTOVER;
  if (!value) return undefined;
  const date = new Date(value);
  return Number.isFinite(date.valueOf()) && date.toISOString() === value
    ? date
    : undefined;
}

async function readOnboardingAccount(username: string) {
  const connection = getCognitoConnection();
  if (!connection) throw new Error("Missing Cognito configuration");
  const account = await connection.client.send(
    new AdminGetUserCommand({
      UserPoolId: connection.config.userPoolId,
      Username: username,
    }),
    { abortSignal: AbortSignal.timeout(2_000) },
  );
  return {
    username: account.Username,
    enabled: account.Enabled,
    createdAt: account.UserCreateDate,
    subjects: account.UserAttributes?.filter(({ Name }) => Name === "sub").map(
      ({ Value }) => Value,
    ),
  };
}

export async function completeNotificationOnboarding(
  input: {
    userId: string;
    sub: string;
    username: string;
    name: string;
    role: ApplicationRole;
    cutover: Date;
    occurredAt: Date;
  },
  readAccount = readOnboardingAccount,
) {
  if (!onboardingCutover(input.role)) return;
  try {
    const account = await readAccount(input.username);
    if (
      account.enabled !== true ||
      account.username !== input.username ||
      account.subjects?.length !== 1 ||
      account.subjects[0] !== input.sub ||
      !account.createdAt ||
      !Number.isFinite(account.createdAt.valueOf())
    )
      return;
    const name = input.name.trim();
    if (!name || Array.from(name).length > 150 || name.includes("\0")) return;
    const { db } = await import("@/db");
    const created = account.createdAt.toISOString();
    const inserted = await db.execute(sql`
      WITH candidate AS (
        UPDATE public.users SET notification_onboarding_cutover = NULL
        WHERE id = ${input.userId} AND cognito_sub = ${input.sub}
          AND notification_onboarding_cutover = ${input.cutover.toISOString()}::timestamptz
        RETURNING id
      )
      INSERT INTO public.notification_outbox
        (event_type, user_id, onboarding_role, onboarding_name, occurred_at)
      SELECT 'USER_FIRST_LOGIN', id, ${input.role}, ${name},
        ${input.occurredAt.toISOString()}::timestamptz
      FROM candidate WHERE ${created}::timestamptz >= ${input.cutover.toISOString()}::timestamptz
      ON CONFLICT (event_type, user_id) DO NOTHING
    `);
    if (inserted.rowCount) wakeNotificationDispatcher();
  } catch {
    console.warn("Notification onboarding capture deferred");
  }
}

type Transaction = Pick<typeof import("@/db").db, "execute">;

export async function recordAssignmentNotification(
  tx: Transaction,
  assignment: CareAssignment,
  transition: "activated" | "revoked",
) {
  if (process.env.DMS_NOTIFICATION_ASSIGNMENTS_ENABLED !== "true") return false;
  const role =
    assignment.careScope === "MEDICAL"
      ? "DOCTOR"
      : assignment.careScope === "NUTRITION"
        ? "NUTRITIONIST"
        : undefined;
  if (!role) return false;
  const suffix = transition === "activated" ? "ASSIGNED" : "ASSIGNMENT_REVOKED";
  const inserted = await tx.execute(sql`
    INSERT INTO public.notification_outbox (event_type, assignment_id)
    VALUES (${`PATIENT_${role}_${suffix}`}, ${assignment.id})
    ON CONFLICT (event_type, assignment_id) DO NOTHING
  `);
  return Boolean(inserted.rowCount);
}
