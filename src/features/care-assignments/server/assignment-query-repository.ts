import "server-only";

import { and, desc, eq, inArray, isNull, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { careAssignments } from "@/db/schema/care-assignments";
import { patientProfiles } from "@/db/schema/patient-profiles";
import { users } from "@/db/schema/users";
import { DIRECTORY_BATCH_SIZE } from "@/features/admin-users/admin-user-types";
import type {
  AssignmentFilters,
  AssignmentSummary,
} from "../admin-assignment-types";
import type { AssignmentKeyset } from "./assignment-references";
import {
  assignmentsBefore,
  assignmentTimestampUtc,
} from "./assignment-repository";

export const ASSIGNMENT_PAGE_SIZE = 20;

const patientUsers = alias(users, "assignment_patient");
const providerUsers = alias(users, "assignment_professional");

function summaries(db: typeof import("@/db").db) {
  return db
    .select({
      id: careAssignments.id,
      patientName: patientUsers.fullName,
      providerName: providerUsers.fullName,
      careScope: careAssignments.careScope,
      status: careAssignments.status,
      assignedAt: assignmentTimestampUtc(careAssignments.assignedAt),
      revokedAt: assignmentTimestampUtc(careAssignments.revokedAt),
    })
    .from(careAssignments)
    .innerJoin(
      patientProfiles,
      eq(careAssignments.patientId, patientProfiles.id),
    )
    .innerJoin(patientUsers, eq(patientProfiles.userId, patientUsers.id))
    .innerJoin(providerUsers, eq(careAssignments.providerId, providerUsers.id));
}

export async function findAssignmentSummary(
  id: string,
): Promise<AssignmentSummary | undefined> {
  const { db } = await import("@/db");
  const rows = await summaries(db).where(eq(careAssignments.id, id)).limit(1);
  return rows[0];
}

export async function findAssignmentPage(
  filters: AssignmentFilters,
  cursor?: AssignmentKeyset,
): Promise<AssignmentSummary[]> {
  const { db } = await import("@/db");
  const scope =
    filters.scope === "UNCLASSIFIED"
      ? isNull(careAssignments.careScope)
      : filters.scope !== "ALL"
        ? eq(careAssignments.careScope, filters.scope)
        : undefined;
  return summaries(db)
    .where(
      and(
        filters.patient
          ? sql`strpos(lower(${patientUsers.fullName}), lower(${filters.patient})) > 0`
          : undefined,
        filters.provider
          ? sql`strpos(lower(${providerUsers.fullName}), lower(${filters.provider})) > 0`
          : undefined,
        filters.status !== "ALL"
          ? eq(careAssignments.status, filters.status)
          : undefined,
        scope,
        cursor ? assignmentsBefore(cursor) : undefined,
      ),
    )
    .orderBy(desc(careAssignments.assignedAt), desc(careAssignments.id))
    .limit(ASSIGNMENT_PAGE_SIZE + 1);
}

export async function findSelectorProfiles(subjects: readonly string[]) {
  const uniqueSubjects = [...new Set(subjects)];
  if (uniqueSubjects.length === 0) return [];
  if (uniqueSubjects.length > DIRECTORY_BATCH_SIZE)
    throw new Error("Assignment selector batch exceeded");
  const { db } = await import("@/db");
  return db
    .select({
      subject: users.cognitoSub,
      userId: users.id,
      name: users.fullName,
      patientProfileId: patientProfiles.id,
      photoKey: users.photoObjectKey,
    })
    .from(users)
    .leftJoin(patientProfiles, eq(patientProfiles.userId, users.id))
    .where(inArray(users.cognitoSub, uniqueSubjects));
}
