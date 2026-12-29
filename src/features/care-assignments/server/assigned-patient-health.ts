import "server-only";

import { and, desc, eq, gte } from "drizzle-orm";
import { unstable_rethrow } from "next/navigation";
import { exerciseLogs } from "@/db/schema/exercise-logs";
import { glucoseReadings } from "@/db/schema/glucose-readings";
import { mealLogs } from "@/db/schema/meal-logs";
import { medicationLogs } from "@/db/schema/medication-logs";
import { prescriptions } from "@/db/schema/prescriptions";
import { getProviderRecordAccess } from "@/features/authorization/server/patient-record-access";
import { reportServerError } from "@/server/report-server-error";
import type { AssignedPatientDetail } from "../assigned-patient-types";
import type { ProfessionalRole } from "../assignment-types";
import { getMyAssignedPatientOverview } from "./assigned-patient-service";

const DAY_MS = 24 * 60 * 60 * 1000;
export const HEALTH_WINDOW_DAYS = 14;
export const NUTRITION_WINDOW_DAYS = 7;
const ROW_LIMIT = 100;

const num = (value: string | null) => (value === null ? null : Number(value));

export type GlucosePoint = {
  value: number;
  context: string;
  measuredAt: string;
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
};
export type ExerciseEntry = {
  activityName: string;
  durationMinutes: number;
  caloriesBurned: number | null;
  performedAt: string;
};
type Failure = Exclude<AssignedPatientDetail, { status: "ready" }>;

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

export async function readAssignedPatientHealth(
  input: string,
): Promise<
  | { status: "ready"; glucose: GlucosePoint[]; adherence: AdherenceCounts }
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
    const [glucose, logs] = await Promise.all([
      db
        .select({
          value: glucoseReadings.glucoseMgDl,
          context: glucoseReadings.context,
          measuredAt: glucoseReadings.measuredAt,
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
      glucose: glucose.map((row) => ({
        value: Number(row.value),
        context: row.context,
        measuredAt: row.measuredAt.toISOString(),
      })),
      adherence,
    };
  } catch (error) {
    unstable_rethrow(error);
    reportServerError("Load assigned patient health failed", error);
    return { status: "unavailable" };
  }
}

export async function readAssignedPatientNutrition(
  input: string,
): Promise<
  { status: "ready"; meals: MealEntry[]; exercise: ExerciseEntry[] } | Failure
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
    const [meals, exercise] = await Promise.all([
      db
        .select({
          foodName: mealLogs.foodName,
          calories: mealLogs.calories,
          carbohydratesG: mealLogs.carbohydratesG,
          proteinG: mealLogs.proteinG,
          fatG: mealLogs.fatG,
          consumedAt: mealLogs.consumedAt,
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
      meals: meals.map((row) => ({
        foodName: row.foodName,
        calories: num(row.calories),
        carbohydratesG: num(row.carbohydratesG),
        proteinG: num(row.proteinG),
        fatG: num(row.fatG),
        consumedAt: row.consumedAt.toISOString(),
      })),
      exercise: exercise.map((row) => ({
        activityName: row.activityName,
        durationMinutes: row.durationMinutes,
        caloriesBurned: num(row.caloriesBurned),
        performedAt: row.performedAt.toISOString(),
      })),
    };
  } catch (error) {
    unstable_rethrow(error);
    reportServerError("Load assigned patient nutrition failed", error);
    return { status: "unavailable" };
  }
}
