import "server-only";

import { and, desc, eq, isNotNull, ne, or, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { careAssignments } from "@/db/schema/care-assignments";
import { patientProfiles } from "@/db/schema/patient-profiles";
import { users } from "@/db/schema/users";
import type { CareScope } from "../assignment-types";
import type { AssignmentKeyset } from "./assignment-references";
import {
  activeProviderAssignmentConditions,
  assignmentsBefore,
  assignmentTimestampUtc,
} from "./assignment-repository";

export const ASSIGNED_PATIENT_PAGE_SIZE = 20;

type ProviderIdentity = {
  userId: string;
  subject: string;
  careScope: CareScope;
};

const provider = alias(users, "assigned_provider");

function activeAssignments(
  db: typeof import("@/db").db,
  identity: ProviderIdentity,
  cursor?: AssignmentKeyset,
) {
  return db
    .select({
      id: careAssignments.id,
      patientId: careAssignments.patientId,
      assignedAt: careAssignments.assignedAt,
    })
    .from(careAssignments)
    .innerJoin(
      provider,
      and(
        eq(careAssignments.providerId, provider.id),
        eq(provider.cognitoSub, identity.subject),
      ),
    )
    .where(
      and(
        ...activeProviderAssignmentConditions(
          identity.userId,
          identity.careScope,
        ),
        cursor ? assignmentsBefore(cursor) : undefined,
      ),
    )
    .as("active_assignments");
}

function patientConditions(identity: ProviderIdentity, search?: string) {
  return [
    ne(patientProfiles.userId, identity.userId),
    search
      ? sql`strpos(lower(${users.fullName}), lower(${search})) > 0`
      : undefined,
  ];
}

export async function findAssignedPatientCandidates(
  identity: ProviderIdentity,
  filter:
    | { search: string; cursor?: AssignmentKeyset }
    | { patientProfileId: string },
) {
  const { db } = await import("@/db");
  const list = "search" in filter ? filter : undefined;
  const assignments = activeAssignments(db, identity, list?.cursor);
  return db
    .select({
      id: assignments.id,
      assignedAt: assignmentTimestampUtc(assignments.assignedAt),
      patientProfileId: patientProfiles.id,
      userId: users.id,
      subject: users.cognitoSub,
    })
    .from(assignments)
    .innerJoin(patientProfiles, eq(assignments.patientId, patientProfiles.id))
    .innerJoin(users, eq(patientProfiles.userId, users.id))
    .where(
      and(
        ...patientConditions(identity, list?.search),
        isNotNull(users.cognitoSub),
        "patientProfileId" in filter
          ? eq(patientProfiles.id, filter.patientProfileId)
          : undefined,
      ),
    )
    .orderBy(desc(assignments.assignedAt), desc(assignments.id))
    .limit(list ? ASSIGNED_PATIENT_PAGE_SIZE + 1 : 1);
}

type EligibleBinding = {
  id: string;
  patientProfileId: string;
  userId: string;
  subject: string;
};

export async function readEligibleAssignedPatients(
  identity: ProviderIdentity,
  bindings: readonly EligibleBinding[],
  search?: string,
) {
  if (bindings.length === 0) return [];
  const { db } = await import("@/db");
  const assignments = activeAssignments(db, identity);
  return db
    .select({
      patientProfileId: patientProfiles.id,
      name: users.fullName,
      assignedAt: assignmentTimestampUtc(assignments.assignedAt),
    })
    .from(assignments)
    .innerJoin(patientProfiles, eq(assignments.patientId, patientProfiles.id))
    .innerJoin(users, eq(patientProfiles.userId, users.id))
    .where(
      and(
        ...patientConditions(identity, search),
        or(
          ...bindings.map((binding) =>
            and(
              eq(assignments.id, binding.id),
              eq(patientProfiles.id, binding.patientProfileId),
              eq(users.id, binding.userId),
              eq(users.cognitoSub, binding.subject),
            ),
          ),
        ),
      ),
    )
    .orderBy(desc(assignments.assignedAt), desc(assignments.id))
    .limit(bindings.length);
}
