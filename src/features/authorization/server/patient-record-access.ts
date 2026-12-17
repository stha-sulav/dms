import "server-only";

import { and, eq, inArray, ne, type SQL } from "drizzle-orm";
import { type AnyPgColumn, QueryBuilder } from "drizzle-orm/pg-core";
import { z } from "zod";
import { careAssignments } from "@/db/schema/care-assignments";
import { patientProfiles } from "@/db/schema/patient-profiles";
import { users } from "@/db/schema/users";
import type { ProfessionalRole } from "@/features/care-assignments/assignment-types";
import { checkAssignmentEligibility } from "@/features/care-assignments/server/assignment-eligibility";
import {
  activeProviderAssignmentConditions,
  findPatientCandidate,
} from "@/features/care-assignments/server/assignment-repository";
import { getProviderCareScope } from "@/features/care-assignments/server/care-scope";
import {
  isPatientRecordPermission,
  isProviderRecordPermission,
  type PatientRecordPermission,
  type ProviderRecordPermission,
} from "../role-policy";
import {
  AuthorizationError,
  getPermissionAccess,
  requirePermission,
} from "./authorization";

const patientProfileIdSchema = z.uuid();
const query = new QueryBuilder();

export async function getProviderRecordAccess(
  permission: ProviderRecordPermission,
  routeRole?: ProfessionalRole,
) {
  if (!isProviderRecordPermission(permission))
    return { status: "forbidden" } as const;
  const access = await getPermissionAccess(permission, {
    requireEnabled: true,
    requireVerifiedEmail: true,
  });
  if (access.status !== "allowed") return access;
  const { role } = access;
  if (
    (role !== "DOCTOR" && role !== "NUTRITIONIST") ||
    (routeRole !== undefined && role !== routeRole)
  )
    return {
      status: "forbidden",
      dashboardPath: access.dashboardPath,
    } as const;
  return { ...access, role, careScope: getProviderCareScope(role) };
}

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
      .where(
        and(
          eq(patientProfiles.id, patientProfileId),
          eq(patientProfiles.userId, user.id),
        ),
      ),
  );
}

export async function activeCareAssignmentScope(
  patientProfileId: string,
  permission: ProviderRecordPermission,
  patientIdColumn: AnyPgColumn,
) {
  const binding = await getActiveCareAssignmentBinding(
    patientProfileId,
    permission,
  );
  return boundCareAssignmentScope(binding, patientIdColumn);
}

export async function getActiveCareAssignmentBinding(
  patientProfileId: string,
  permission: ProviderRecordPermission,
) {
  if (!patientProfileIdSchema.safeParse(patientProfileId).success)
    throw new AuthorizationError("forbidden");
  const access = await getProviderRecordAccess(permission);
  if (access.status !== "allowed") throw new AuthorizationError(access.status);
  const { user } = access;

  const patient = await findPatientCandidate(patientProfileId).catch(() => {
    throw new AuthorizationError("unavailable");
  });
  if (!patient?.subject || patient.userId === user.id)
    throw new AuthorizationError("forbidden");
  const eligibility = await checkAssignmentEligibility(patient, "PATIENT");
  if (eligibility.status === "unavailable")
    throw new AuthorizationError("unavailable");
  if (eligibility.status !== "eligible")
    throw new AuthorizationError("forbidden");

  return {
    patientProfileId,
    patient: { userId: patient.userId, subject: patient.subject },
    provider: { userId: user.id, subject: access.identity.sub },
    careScope: access.careScope,
  };
}

export function boundCareAssignmentScope(
  binding: Awaited<ReturnType<typeof getActiveCareAssignmentBinding>>,
  patientIdColumn: AnyPgColumn,
) {
  const { patientProfileId, patient, provider, careScope } = binding;
  return inArray(
    patientIdColumn,
    query
      .select({ id: patientProfiles.id })
      .from(patientProfiles)
      .innerJoin(
        careAssignments,
        eq(careAssignments.patientId, patientProfiles.id),
      )
      .where(
        and(
          eq(patientProfiles.id, patientProfileId),
          ...activeProviderAssignmentConditions(provider.userId, careScope),
          eq(patientProfiles.userId, patient.userId),
          ne(patientProfiles.userId, provider.userId),
          inArray(
            patientProfiles.userId,
            query
              .select({ id: users.id })
              .from(users)
              .where(eq(users.cognitoSub, patient.subject)),
          ),
          inArray(
            careAssignments.providerId,
            query
              .select({ id: users.id })
              .from(users)
              .where(eq(users.cognitoSub, provider.subject)),
          ),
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
