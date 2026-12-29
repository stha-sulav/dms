import "server-only";

import { and, desc, eq, isNotNull, isNull, ne, or } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { careAssignments } from "@/db/schema/care-assignments";
import { patientProfiles } from "@/db/schema/patient-profiles";
import { users } from "@/db/schema/users";
import type { CareScope } from "../assignment-types";
import type { CareTeamScope } from "../care-team-types";
import type { AssignmentKeyset } from "./assignment-references";
import {
  assignmentsBefore,
  assignmentTimestampUtc,
} from "./assignment-repository";

export const CARE_TEAM_PAGE_SIZE = 20;

type PatientIdentity = { userId: string; subject: string };

const owner = alias(users, "care_team_owner");

export async function findCareTeamProfile(patient: PatientIdentity) {
  const { db } = await import("@/db");
  const [profile] = await db
    .select({ id: patientProfiles.id })
    .from(patientProfiles)
    .innerJoin(owner, eq(patientProfiles.userId, owner.id))
    .where(
      and(
        eq(patientProfiles.userId, patient.userId),
        eq(owner.cognitoSub, patient.subject),
      ),
    )
    .limit(1);
  return profile;
}

function ownedActiveRelationships(
  db: typeof import("@/db").db,
  patient: PatientIdentity,
  patientProfileId: string,
  scope: CareTeamScope,
  cursor?: AssignmentKeyset,
) {
  return db
    .select({
      id: careAssignments.id,
      providerId: careAssignments.providerId,
      assignedAt: careAssignments.assignedAt,
      careScope: careAssignments.careScope,
    })
    .from(careAssignments)
    .innerJoin(
      patientProfiles,
      eq(careAssignments.patientId, patientProfiles.id),
    )
    .innerJoin(owner, eq(patientProfiles.userId, owner.id))
    .where(
      and(
        eq(careAssignments.patientId, patientProfileId),
        eq(patientProfiles.userId, patient.userId),
        eq(owner.cognitoSub, patient.subject),
        ne(careAssignments.providerId, patient.userId),
        eq(careAssignments.status, "ACTIVE"),
        isNull(careAssignments.revokedAt),
        scope === "ALL"
          ? isNotNull(careAssignments.careScope)
          : eq(careAssignments.careScope, scope),
        cursor ? assignmentsBefore(cursor) : undefined,
      ),
    )
    .as("owned_active_relationships");
}

export async function findCareTeamCandidates(
  patient: PatientIdentity,
  patientProfileId: string,
  scope: CareTeamScope,
  cursor?: AssignmentKeyset,
) {
  const { db } = await import("@/db");
  const relationships = ownedActiveRelationships(
    db,
    patient,
    patientProfileId,
    scope,
    cursor,
  );
  return db
    .select({
      id: relationships.id,
      assignedAt: assignmentTimestampUtc(relationships.assignedAt),
      careScope: relationships.careScope,
      userId: users.id,
      subject: users.cognitoSub,
    })
    .from(relationships)
    .innerJoin(users, eq(relationships.providerId, users.id))
    .where(isNotNull(users.cognitoSub))
    .orderBy(desc(relationships.assignedAt), desc(relationships.id))
    .limit(CARE_TEAM_PAGE_SIZE + 1);
}

type EligibleProfessionalBinding = {
  id: string;
  userId: string;
  subject: string;
  careScope: CareScope;
};

export async function readEligibleCareTeam(
  patient: PatientIdentity,
  patientProfileId: string,
  scope: CareTeamScope,
  bindings: readonly EligibleProfessionalBinding[],
) {
  if (bindings.length === 0) return [];
  const { db } = await import("@/db");
  const relationships = ownedActiveRelationships(
    db,
    patient,
    patientProfileId,
    scope,
  );
  return db
    .select({
      id: relationships.id,
      name: users.fullName,
      assignedAt: assignmentTimestampUtc(relationships.assignedAt),
      userId: users.id,
      photoKey: users.photoObjectKey,
    })
    .from(relationships)
    .innerJoin(users, eq(relationships.providerId, users.id))
    .where(
      or(
        ...bindings.map((binding) =>
          and(
            eq(relationships.id, binding.id),
            eq(relationships.careScope, binding.careScope),
            eq(users.id, binding.userId),
            eq(users.cognitoSub, binding.subject),
          ),
        ),
      ),
    )
    .orderBy(desc(relationships.assignedAt), desc(relationships.id))
    .limit(bindings.length);
}
