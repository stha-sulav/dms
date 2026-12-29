import "server-only";

import { and, eq, inArray, isNull, ne, type SQL, sql } from "drizzle-orm";
import { type AnyPgColumn, alias } from "drizzle-orm/pg-core";
import {
  type CareAssignment,
  careAssignments,
} from "@/db/schema/care-assignments";
import { patientProfiles } from "@/db/schema/patient-profiles";
import { users } from "@/db/schema/users";
import { recordAssignmentNotification } from "@/features/notifications/server/notification-capture";
import { wakeNotificationDispatcher } from "@/features/notifications/server/notification-dispatcher";
import type {
  AssignmentId,
  CareScope,
  CurrentAssignmentStatus,
} from "../assignment-types";
import type { AssignmentKeyset } from "./assignment-references";

export type AssignmentAccountCandidate = {
  userId: string;
  subject: string | null;
};

export function activeProviderAssignmentConditions(
  providerId: string,
  careScope: CareScope,
) {
  return [
    eq(careAssignments.providerId, providerId),
    eq(careAssignments.status, "ACTIVE"),
    isNull(careAssignments.revokedAt),
    eq(careAssignments.careScope, careScope),
  ];
}

export function assignmentTimestampUtc(
  column: AnyPgColumn<{ notNull: true }>,
): SQL<string>;
export function assignmentTimestampUtc(column: AnyPgColumn): SQL<string | null>;
export function assignmentTimestampUtc(column: AnyPgColumn) {
  return sql<
    string | null
  >`to_char(${column} at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`;
}

export function assignmentsBefore(cursor: AssignmentKeyset) {
  return sql`(${careAssignments.assignedAt}, ${careAssignments.id}) < (${cursor.assignedAt}::timestamptz, ${cursor.id}::uuid)`;
}

type AssignmentParties = {
  patientProfileId: string;
  patient: AssignmentAccountCandidate;
  provider: AssignmentAccountCandidate;
};

type Transaction = Parameters<
  Parameters<typeof import("@/db").db.transaction>[0]
>[0];

type MutationResult =
  | { status: "success" | "already-revoked"; assignment: CareAssignment }
  | {
      status:
        | "conflict"
        | "stale"
        | "not-found"
        | "unavailable"
        | "unconfirmed";
    };

export async function findAssignmentById(id: AssignmentId) {
  const { db } = await import("@/db");
  const [assignment] = await db
    .select()
    .from(careAssignments)
    .where(eq(careAssignments.id, id))
    .limit(1);
  return assignment;
}

export async function findCurrentAssignment(
  patientProfileId: string,
  providerUserId: string,
) {
  const { db } = await import("@/db");
  const [assignment] = await db
    .select()
    .from(careAssignments)
    .where(
      and(
        eq(careAssignments.patientId, patientProfileId),
        eq(careAssignments.providerId, providerUserId),
        inArray(careAssignments.status, ["PENDING", "ACTIVE"]),
      ),
    )
    .limit(1);
  return assignment;
}

export async function findPatientCandidate(patientProfileId: string) {
  const { db } = await import("@/db");
  const [candidate] = await db
    .select({ userId: users.id, subject: users.cognitoSub })
    .from(patientProfiles)
    .innerJoin(users, eq(patientProfiles.userId, users.id))
    .where(eq(patientProfiles.id, patientProfileId))
    .limit(1);
  return candidate;
}

export async function findProviderCandidate(providerUserId: string) {
  const { db } = await import("@/db");
  const [candidate] = await db
    .select({ userId: users.id, subject: users.cognitoSub })
    .from(users)
    .where(eq(users.id, providerUserId))
    .limit(1);
  return candidate;
}

const providerUsers = alias(users, "assignment_provider");

export async function lockMatchingParties(
  tx: Transaction,
  parties: AssignmentParties,
) {
  const { patient, provider, patientProfileId } = parties;
  if (
    !patient.subject ||
    !provider.subject ||
    patient.userId === provider.userId
  )
    return false;
  const [match] = await tx
    .select({ id: patientProfiles.id })
    .from(patientProfiles)
    .innerJoin(users, eq(patientProfiles.userId, users.id))
    .innerJoin(providerUsers, eq(providerUsers.id, provider.userId))
    .where(
      and(
        eq(patientProfiles.id, patientProfileId),
        eq(users.id, patient.userId),
        eq(users.cognitoSub, patient.subject),
        eq(providerUsers.cognitoSub, provider.subject),
        ne(patientProfiles.userId, providerUsers.id),
      ),
    )
    .for("share");
  return match !== undefined;
}

function postgresFailure(error: unknown): {
  code?: unknown;
  constraint?: unknown;
} {
  if (!error || typeof error !== "object") return {};
  if ("code" in error) {
    return {
      code: error.code,
      constraint: "constraint" in error ? error.constraint : undefined,
    };
  }
  return "cause" in error &&
    error.cause &&
    typeof error.cause === "object" &&
    "code" in error.cause
    ? postgresFailure(error.cause)
    : {};
}

async function mutate(
  execute: (
    tx: Transaction,
    markWrite: () => void,
    markNotification: () => void,
  ) => Promise<MutationResult>,
): Promise<MutationResult> {
  let wrote = false;
  let notificationInserted = false;
  let result: MutationResult;
  try {
    const { db } = await import("@/db");
    result = await db.transaction((tx) =>
      execute(
        tx,
        () => {
          wrote = true;
        },
        () => {
          notificationInserted = true;
        },
      ),
    );
  } catch (error) {
    const { code, constraint } = postgresFailure(error);
    if (code === "23505" && constraint === "uq_care_current_assignment")
      return { status: "conflict" };
    const rolledBack =
      code === "40001" ||
      code === "40P01" ||
      (typeof code === "string" && /^23[0-9A-Z]{3}$/.test(code));
    return { status: wrote && !rolledBack ? "unconfirmed" : "unavailable" };
  }
  if (notificationInserted) wakeNotificationDispatcher();
  return result;
}

export function insertPendingAssignment(
  parties: AssignmentParties,
  careScope: CareScope,
) {
  return mutate(async (tx, markWrite) => {
    if (!(await lockMatchingParties(tx, parties))) return { status: "stale" };
    markWrite();
    const [assignment] = await tx
      .insert(careAssignments)
      .values({
        patientId: parties.patientProfileId,
        providerId: parties.provider.userId,
        careScope,
        status: "PENDING",
      })
      .returning();
    if (!assignment) throw new Error("Missing assignment insert result");
    return { status: "success", assignment };
  });
}

export function activatePendingAssignment(
  id: AssignmentId,
  parties: AssignmentParties,
  careScope: CareScope,
) {
  return mutate(async (tx, markWrite, markNotification) => {
    if (!(await lockMatchingParties(tx, parties))) return { status: "stale" };
    markWrite();
    const [assignment] = await tx
      .update(careAssignments)
      .set({ status: "ACTIVE" })
      .where(
        and(
          eq(careAssignments.id, id),
          eq(careAssignments.patientId, parties.patientProfileId),
          eq(careAssignments.providerId, parties.provider.userId),
          eq(careAssignments.careScope, careScope),
          eq(careAssignments.status, "PENDING"),
          isNull(careAssignments.revokedAt),
        ),
      )
      .returning();
    if (!assignment) return { status: "stale" };
    if (await recordAssignmentNotification(tx, assignment, "activated"))
      markNotification();
    return { status: "success", assignment };
  });
}

export function revokeCurrentAssignment(
  id: AssignmentId,
  expectedStatus: CurrentAssignmentStatus,
) {
  return mutate(async (tx, markWrite, markNotification) => {
    markWrite();
    const [assignment] = await tx
      .update(careAssignments)
      .set({
        status: "REVOKED",
        revokedAt: sql`greatest(clock_timestamp(), ${careAssignments.assignedAt})`,
      })
      .where(
        and(
          eq(careAssignments.id, id),
          eq(careAssignments.status, expectedStatus),
          isNull(careAssignments.revokedAt),
        ),
      )
      .returning();
    if (assignment) {
      if (
        expectedStatus === "ACTIVE" &&
        (await recordAssignmentNotification(tx, assignment, "revoked"))
      )
        markNotification();
      return { status: "success", assignment };
    }
    const [current] = await tx
      .select()
      .from(careAssignments)
      .where(eq(careAssignments.id, id))
      .limit(1);
    if (current?.status === "REVOKED")
      return { status: "already-revoked", assignment: current };
    return { status: current ? "stale" : "not-found" };
  });
}
