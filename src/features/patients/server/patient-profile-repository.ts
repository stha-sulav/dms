import "server-only";

import { eq, sql } from "drizzle-orm";
import type { db } from "@/db";
import { patientProfiles } from "@/db/schema/patient-profiles";
import {
  diagnosisBeforeBirth,
  type PatientProfileChanges,
  type PatientProfileErrors,
} from "../schemas/patient-profile-schema";

const profileColumns = {
  dateOfBirth: patientProfiles.dateOfBirth,
  diabetesType: patientProfiles.diabetesType,
  diagnosisDate: patientProfiles.diagnosisDate,
  heightCm: patientProfiles.heightCm,
  weightKg: patientProfiles.weightKg,
};

// Set by the assigned doctor (see care-assignments target-range). Read-only here.
const targetColumns = {
  targetGlucoseMin: patientProfiles.targetGlucoseMin,
  targetGlucoseMax: patientProfiles.targetGlucoseMax,
};

function selectProfile(connection: Pick<typeof db, "select">, userId: string) {
  return connection
    .select({
      ...profileColumns,
      completedAt: patientProfiles.onboardingCompletedAt,
      contactNumber: patientProfiles.contactNumber,
      ...targetColumns,
    })
    .from(patientProfiles)
    .where(eq(patientProfiles.userId, userId));
}

type ProfileRow = Awaited<ReturnType<typeof selectProfile>>[number];
export type HealthProfile = Omit<ProfileRow, "completedAt">;

function toHealthProfile({ completedAt, ...profile }: ProfileRow) {
  return { profile, complete: completedAt !== null };
}

export async function ensurePatientProfile(
  connection: Pick<typeof db, "insert">,
  userId: string,
) {
  await connection
    .insert(patientProfiles)
    .values({ userId })
    .onConflictDoNothing({ target: patientProfiles.userId });
}

export async function readPatientProfile(userId: string) {
  const { db } = await import("@/db");
  const [row] = await selectProfile(db, userId);
  return row ? toHealthProfile(row) : undefined;
}

export async function readPatientProfileId(userId: string) {
  const { db } = await import("@/db");
  const [row] = await db
    .select({ id: patientProfiles.id })
    .from(patientProfiles)
    .where(eq(patientProfiles.userId, userId));
  return row?.id;
}

export async function readPatientDiagnosisDate(userId: string) {
  const { db } = await import("@/db");
  const [row] = await db
    .select({ diagnosisDate: patientProfiles.diagnosisDate })
    .from(patientProfiles)
    .where(eq(patientProfiles.userId, userId));
  return row?.diagnosisDate;
}

export async function hasCompletedPatientOnboarding(userId: string) {
  const { db } = await import("@/db");
  const [row] = await db
    .select({
      complete: sql<boolean>`${patientProfiles.onboardingCompletedAt} is not null`,
    })
    .from(patientProfiles)
    .where(eq(patientProfiles.userId, userId));
  return row?.complete ?? false;
}

export async function savePatientProfile(
  userId: string,
  changes: PatientProfileChanges,
  isOnboarding: boolean,
  cognitoBirth?: { date: string | undefined },
) {
  const { db } = await import("@/db");
  return db.transaction(
    async (tx) => {
      if (isOnboarding) await ensurePatientProfile(tx, userId);
      const [current] = await selectProfile(tx, userId).for("update");
      if (!current) return { status: "needs-onboarding" } as const;

      if (isOnboarding && current.completedAt !== null)
        return { status: "saved", ...toHealthProfile(current) } as const;
      if (!isOnboarding && current.completedAt === null)
        return { status: "needs-onboarding" } as const;

      const dateOfBirth = cognitoBirth
        ? cognitoBirth.date
        : (changes.dateOfBirth ?? current.dateOfBirth);
      const diagnosisDate =
        changes.diagnosisDate === undefined
          ? current.diagnosisDate
          : changes.diagnosisDate;
      if (dateOfBirth && diagnosisDate && diagnosisDate < dateOfBirth) {
        const fieldErrors: PatientProfileErrors = {
          diagnosisDate: [diagnosisBeforeBirth],
        };
        return { status: "invalid", fieldErrors } as const;
      }

      if (
        !isOnboarding &&
        Object.values(changes).every((value) => value === undefined)
      )
        return { status: "saved", ...toHealthProfile(current) } as const;

      const [updated] = await tx
        .update(patientProfiles)
        .set({
          ...changes,
          ...(isOnboarding && {
            onboardingCompletedAt: sql`clock_timestamp()`,
          }),
        })
        .where(eq(patientProfiles.userId, userId))
        .returning({
          ...profileColumns,
          completedAt: patientProfiles.onboardingCompletedAt,
          contactNumber: patientProfiles.contactNumber,
          ...targetColumns,
        });

      if (!updated) throw new Error("Patient profile update affected no rows.");
      return { status: "saved", ...toHealthProfile(updated) } as const;
    },
    { isolationLevel: "read committed" },
  );
}
