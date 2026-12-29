import "server-only";

import { and, desc, eq, gte } from "drizzle-orm";
import { unstable_rethrow } from "next/navigation";
import { careAssignments } from "@/db/schema/care-assignments";
import { exerciseLogs } from "@/db/schema/exercise-logs";
import { glucoseReadings } from "@/db/schema/glucose-readings";
import { mealLogs } from "@/db/schema/meal-logs";
import { medicationLogs } from "@/db/schema/medication-logs";
import { patientProfiles } from "@/db/schema/patient-profiles";
import { prescriptions } from "@/db/schema/prescriptions";
import {
  boundCareAssignmentScope,
  getActiveCareAssignmentBinding,
  getProviderRecordAccess,
} from "@/features/authorization/server/patient-record-access";
import { reportServerError } from "@/server/report-server-error";
import type { AssignedPatientDetail } from "../assigned-patient-types";
import type { ProfessionalRole } from "../assignment-types";
import type { TargetRangeInput } from "../schemas/target-range-schema";
import { getMyAssignedPatientOverview } from "./assigned-patient-service";
import {
  activeProviderAssignmentConditions,
  lockMatchingParties,
} from "./assignment-repository";

const DAY_MS = 24 * 60 * 60 * 1000;
export const HEALTH_WINDOW_DAYS = 14;
export const NUTRITION_WINDOW_DAYS = 7;
const ROW_LIMIT = 100;

const num = (value: string | null) => (value === null ? null : Number(value));

export type GlucosePoint = {
  value: number;
  context: string;
  measuredAt: string;
  notes: string | null;
};
export type PatientHealthProfile = {
  diabetesType: string | null;
  diagnosisDate: string | null;
  dateOfBirth: string | null;
  heightCm: number | null;
  weightKg: number | null;
  targetGlucoseMin: number | null;
  targetGlucoseMax: number | null;
};
export type AdherenceCounts = {
  taken: number;
  missed: number;
  skipped: number;
};
export type MealEntry = {
  foodName: string;
  calories: number | null;
  carbohydratesG: number | null;
  proteinG: number | null;
  fatG: number | null;
  consumedAt: string;
  notes: string | null;
};
export type ExerciseEntry = {
  activityName: string;
  durationMinutes: number;
  caloriesBurned: number | null;
  performedAt: string;
  notes: string | null;
};
type Failure = Exclude<AssignedPatientDetail, { status: "ready" }>;

// Patient-reported profile. Read only after verifiedPatient() confirms the assignment.
async function readProfile(patientId: string): Promise<PatientHealthProfile> {
  const { db } = await import("@/db");
  const [row] = await db
    .select({
      diabetesType: patientProfiles.diabetesType,
      diagnosisDate: patientProfiles.diagnosisDate,
      dateOfBirth: patientProfiles.dateOfBirth,
      heightCm: patientProfiles.heightCm,
      weightKg: patientProfiles.weightKg,
      targetGlucoseMin: patientProfiles.targetGlucoseMin,
      targetGlucoseMax: patientProfiles.targetGlucoseMax,
    })
    .from(patientProfiles)
    .where(eq(patientProfiles.id, patientId));
  return {
    diabetesType: row?.diabetesType ?? null,
    diagnosisDate: row?.diagnosisDate ?? null,
    dateOfBirth: row?.dateOfBirth ?? null,
    heightCm: num(row?.heightCm ?? null),
    weightKg: num(row?.weightKg ?? null),
    targetGlucoseMin: num(row?.targetGlucoseMin ?? null),
    targetGlucoseMax: num(row?.targetGlucoseMax ?? null),
  };
}

/** Re-checks the specific permission and the live assignment before any read. */
async function verifiedPatient(
  permission: "health-records:monitor-assigned" | "nutrition:review-assigned",
  role: ProfessionalRole,
  input: string,
): Promise<{ status: "ready"; id: string } | Failure> {
  const access = await getProviderRecordAccess(permission, role);
  if (access.status !== "allowed") return { status: access.status };
  const overview = await getMyAssignedPatientOverview(role, input);
  if (overview.status !== "ready") return overview;
  return { status: "ready", id: input };
}

export async function readAssignedPatientHealth(input: string): Promise<
  | {
      status: "ready";
      profile: PatientHealthProfile;
      glucose: GlucosePoint[];
      adherence: AdherenceCounts;
    }
  | Failure
> {
  try {
    const patient = await verifiedPatient(
      "health-records:monitor-assigned",
      "DOCTOR",
      input,
    );
    if (patient.status !== "ready") return patient;
    const since = new Date(Date.now() - HEALTH_WINDOW_DAYS * DAY_MS);
    const { db } = await import("@/db");
    const [profile, glucose, logs] = await Promise.all([
      readProfile(patient.id),
      db
        .select({
          value: glucoseReadings.glucoseMgDl,
          context: glucoseReadings.context,
          measuredAt: glucoseReadings.measuredAt,
          notes: glucoseReadings.notes,
        })
        .from(glucoseReadings)
        .where(
          and(
            eq(glucoseReadings.patientId, patient.id),
            gte(glucoseReadings.measuredAt, since),
          ),
        )
        .orderBy(desc(glucoseReadings.measuredAt))
        .limit(ROW_LIMIT),
      db
        .select({ status: medicationLogs.status })
        .from(medicationLogs)
        .innerJoin(
          prescriptions,
          eq(medicationLogs.prescriptionId, prescriptions.id),
        )
        .where(
          and(
            eq(prescriptions.patientId, patient.id),
            gte(medicationLogs.scheduledAt, since),
          ),
        )
        .limit(ROW_LIMIT * 5),
    ]);
    const adherence = { taken: 0, missed: 0, skipped: 0 };
    for (const { status } of logs) {
      if (status === "TAKEN") adherence.taken++;
      else if (status === "MISSED") adherence.missed++;
      else adherence.skipped++;
    }
    return {
      status: "ready",
      profile,
      glucose: glucose.map((row) => ({
        value: Number(row.value),
        context: row.context,
        measuredAt: row.measuredAt.toISOString(),
        notes: row.notes,
      })),
      adherence,
    };
  } catch (error) {
    unstable_rethrow(error);
    reportServerError("Load assigned patient health failed", error);
    return { status: "unavailable" };
  }
}

export async function readAssignedPatientNutrition(input: string): Promise<
  | {
      status: "ready";
      profile: PatientHealthProfile;
      meals: MealEntry[];
      exercise: ExerciseEntry[];
    }
  | Failure
> {
  try {
    const patient = await verifiedPatient(
      "nutrition:review-assigned",
      "NUTRITIONIST",
      input,
    );
    if (patient.status !== "ready") return patient;
    const since = new Date(Date.now() - NUTRITION_WINDOW_DAYS * DAY_MS);
    const { db } = await import("@/db");
    const [profile, meals, exercise] = await Promise.all([
      readProfile(patient.id),
      db
        .select({
          foodName: mealLogs.foodName,
          calories: mealLogs.calories,
          carbohydratesG: mealLogs.carbohydratesG,
          proteinG: mealLogs.proteinG,
          fatG: mealLogs.fatG,
          consumedAt: mealLogs.consumedAt,
          notes: mealLogs.notes,
        })
        .from(mealLogs)
        .where(
          and(
            eq(mealLogs.patientId, patient.id),
            gte(mealLogs.consumedAt, since),
          ),
        )
        .orderBy(desc(mealLogs.consumedAt))
        .limit(ROW_LIMIT),
      db
        .select({
          activityName: exerciseLogs.activityName,
          durationMinutes: exerciseLogs.durationMinutes,
          caloriesBurned: exerciseLogs.caloriesBurned,
          performedAt: exerciseLogs.performedAt,
          notes: exerciseLogs.notes,
        })
        .from(exerciseLogs)
        .where(
          and(
            eq(exerciseLogs.patientId, patient.id),
            gte(exerciseLogs.performedAt, since),
          ),
        )
        .orderBy(desc(exerciseLogs.performedAt))
        .limit(ROW_LIMIT),
    ]);
    return {
      status: "ready",
      profile,
      meals: meals.map((row) => ({
        foodName: row.foodName,
        calories: num(row.calories),
        carbohydratesG: num(row.carbohydratesG),
        proteinG: num(row.proteinG),
        fatG: num(row.fatG),
        consumedAt: row.consumedAt.toISOString(),
        notes: row.notes,
      })),
      exercise: exercise.map((row) => ({
        activityName: row.activityName,
        durationMinutes: row.durationMinutes,
        caloriesBurned: num(row.caloriesBurned),
        performedAt: row.performedAt.toISOString(),
        notes: row.notes,
      })),
    };
  } catch (error) {
    unstable_rethrow(error);
    reportServerError("Load assigned patient nutrition failed", error);
    return { status: "unavailable" };
  }
}

/** The assigned doctor sets or clears the patient's glucose target range. */
export async function writeTargetRange(input: TargetRangeInput) {
  const binding = await getActiveCareAssignmentBinding(
    input.patientId,
    "health-records:monitor-assigned",
  );
  const { db } = await import("@/db");

  return db.transaction(async (tx) => {
    if (!(await lockMatchingParties(tx, binding))) return false;

    // Revocation takes a conflicting lock on this exact assignment.
    const [assignment] = await tx
      .select({ id: careAssignments.id })
      .from(careAssignments)
      .where(
        and(
          eq(careAssignments.patientId, binding.patientProfileId),
          ...activeProviderAssignmentConditions(
            binding.provider.userId,
            binding.careScope,
          ),
        ),
      )
      .for("share");
    if (!assignment) return false;

    const [updated] = await tx
      .update(patientProfiles)
      .set({
        targetGlucoseMin: input.targetGlucoseMin,
        targetGlucoseMax: input.targetGlucoseMax,
      })
      .where(boundCareAssignmentScope(binding, patientProfiles.id))
      .returning({ id: patientProfiles.id });
    return updated !== undefined;
  });
}
