import "server-only";

import { and, eq, inArray, isNull, type SQL } from "drizzle-orm";
import { type AnyPgColumn, QueryBuilder } from "drizzle-orm/pg-core";
import { z } from "zod";
import { careAssignments } from "@/db/schema/care-assignments";
import { patientProfiles } from "@/db/schema/patient-profiles";
import { users } from "@/db/schema/users";
import {
  isPatientRecordPermission,
  isProviderRecordPermission,
  type PatientRecordPermission,
  type ProviderRecordPermission,
} from "../role-policy";
import { AuthorizationError, requirePermission } from "./authorization";

const patientProfileIdSchema = z.uuid();
const query = new QueryBuilder();

export async function patientOwnershipScope(
  patientProfileId: string,
  permission: PatientRecordPermission,
  patientIdColumn: AnyPgColumn,
) {
  if (
    !isPatientRecordPermission(permission) ||
    !patientProfileIdSchema.safeParse(patientProfileId).success
  )
    throw new AuthorizationError("forbidden");
  const user = await requirePermission(permission);
  if (user.role !== "PATIENT") throw new AuthorizationError("forbidden");

  return inArray(
    patientIdColumn,
    query
      .select({ id: patientProfiles.id })
      .from(patientProfiles)
      .innerJoin(users, eq(users.id, patientProfiles.userId))
      .where(
        and(
          eq(patientProfiles.id, patientProfileId),
          eq(patientProfiles.userId, user.id),
          eq(users.status, "ACTIVE"),
          eq(users.role, user.role),
        ),
      ),
  );
}

export async function activeCareAssignmentScope(
  patientProfileId: string,
  permission: ProviderRecordPermission,
  patientIdColumn: AnyPgColumn,
) {
  if (
    !isProviderRecordPermission(permission) ||
    !patientProfileIdSchema.safeParse(patientProfileId).success
  )
    throw new AuthorizationError("forbidden");
  const user = await requirePermission(permission);
  if (user.role !== "DOCTOR" && user.role !== "NUTRITIONIST")
    throw new AuthorizationError("forbidden");

  return inArray(
    patientIdColumn,
    query
      .select({ id: patientProfiles.id })
      .from(patientProfiles)
      .innerJoin(
        careAssignments,
        eq(careAssignments.patientId, patientProfiles.id),
      )
      .innerJoin(users, eq(users.id, careAssignments.providerId))
      .where(
        and(
          eq(patientProfiles.id, patientProfileId),
          eq(careAssignments.providerId, user.id),
          eq(careAssignments.status, "ACTIVE"),
          isNull(careAssignments.revokedAt),
          eq(users.status, "ACTIVE"),
          eq(users.role, user.role),
        ),
      ),
  );
}

async function requireMatchingProfile(scope: SQL) {
  let matches: { id: string }[];
  try {
    const { db } = await import("@/db");
    matches = await db
      .select({ id: patientProfiles.id })
      .from(patientProfiles)
      .where(scope)
      .limit(1);
  } catch {
    throw new AuthorizationError("unavailable");
  }
  if (matches.length === 0) throw new AuthorizationError("forbidden");
}

export async function requirePatientOwnership(
  patientProfileId: string,
  permission: PatientRecordPermission,
) {
  await requireMatchingProfile(
    await patientOwnershipScope(
      patientProfileId,
      permission,
      patientProfiles.id,
    ),
  );
}

export async function requireActiveCareAssignment(
  patientProfileId: string,
  permission: ProviderRecordPermission,
) {
  await requireMatchingProfile(
    await activeCareAssignmentScope(
      patientProfileId,
      permission,
      patientProfiles.id,
    ),
  );
}
