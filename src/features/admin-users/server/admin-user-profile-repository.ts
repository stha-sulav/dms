import "server-only";

import { eq, inArray, sql } from "drizzle-orm";
import { patientProfiles } from "@/db/schema/patient-profiles";
import { users } from "@/db/schema/users";
import { DIRECTORY_BATCH_SIZE } from "../admin-user-types";

export async function findProfilesBySubjects(subjects: readonly string[]) {
  const uniqueSubjects = [...new Set(subjects)];
  if (uniqueSubjects.length === 0) return [];
  if (uniqueSubjects.length > DIRECTORY_BATCH_SIZE)
    throw new Error("Directory profile lookup exceeded its batch size");

  const { db } = await import("@/db");
  return db
    .select({
      sub: users.cognitoSub,
      name: users.fullName,
      hasPatientProfile: sql<boolean>`${patientProfiles.id} is not null`,
      onboardingComplete: sql<boolean>`${patientProfiles.onboardingCompletedAt} is not null`,
      userId: users.id,
      photoKey: users.photoObjectKey,
    })
    .from(users)
    .leftJoin(patientProfiles, eq(patientProfiles.userId, users.id))
    .where(inArray(users.cognitoSub, uniqueSubjects));
}
