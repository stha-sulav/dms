import { reportServerError } from "@/server/report-server-error";
import "server-only";

import { and, count, eq, gt, lte, sum } from "drizzle-orm";
import { exerciseLogs } from "@/db/schema/exercise-logs";
import { medicationLogs } from "@/db/schema/medication-logs";
import { patientProfiles } from "@/db/schema/patient-profiles";
import { prescriptions } from "@/db/schema/prescriptions";
import { getPermissionAccess } from "@/features/authorization/server/authorization";
import { readRecentGlucose } from "@/features/glucose/server/glucose-repository";
import { countCurrentPatientPrescriptions } from "@/features/prescriptions/server/prescription-repository";
import { lastSevenDays } from "../dashboard-period";

async function readGlucose() {
  const access = await getPermissionAccess("glucose:manage-own");
  if (access.status !== "allowed") return undefined;
  return (await readRecentGlucose(access.user.id)).map(
    ({ id, measuredAt, glucoseMgDl }) => ({
      id,
      measuredAt: measuredAt.toISOString(),
      glucoseMgDl: Number(glucoseMgDl),
    }),
  );
}

async function readExerciseMinutes({
  start,
  end,
}: ReturnType<typeof lastSevenDays>) {
  const access = await getPermissionAccess("exercise:manage-own");
  if (access.status !== "allowed") return undefined;
  const { db } = await import("@/db");
  const [result] = await db
    .select({ minutes: sum(exerciseLogs.durationMinutes) })
    .from(exerciseLogs)
    .innerJoin(patientProfiles, eq(patientProfiles.id, exerciseLogs.patientId))
    .where(
      and(
        eq(patientProfiles.userId, access.user.id),
        gt(exerciseLogs.performedAt, start),
        lte(exerciseLogs.performedAt, end),
      ),
    );
  return result.minutes === null ? null : Number(result.minutes);
}

async function readDoseOutcomes({
  start,
  end,
}: ReturnType<typeof lastSevenDays>) {
  const access = await getPermissionAccess("medication:record-own-adherence");
  if (access.status !== "allowed") return undefined;
  const { db } = await import("@/db");
  const rows = await db
    .select({ status: medicationLogs.status, total: count() })
    .from(medicationLogs)
    .innerJoin(
      prescriptions,
      eq(prescriptions.id, medicationLogs.prescriptionId),
    )
    .innerJoin(patientProfiles, eq(patientProfiles.id, prescriptions.patientId))
    .where(
      and(
        eq(patientProfiles.userId, access.user.id),
        gt(medicationLogs.scheduledAt, start),
        lte(medicationLogs.scheduledAt, end),
      ),
    )
    .groupBy(medicationLogs.status);
  if (rows.length === 0) return null;
  const totals = { TAKEN: 0, MISSED: 0, SKIPPED: 0 };
  for (const { status, total } of rows) totals[status] = total;
  return totals;
}

export async function readPatientDashboard(now = new Date()) {
  const window = lastSevenDays(now);
  const [glucose, exercise, currentPrescriptions, doseOutcomes] =
    await Promise.all([
      readGlucose().catch((error) => {
        reportServerError("Read dashboard glucose failed", error);
        return undefined;
      }),
      readExerciseMinutes(window).catch((error) => {
        reportServerError("Read dashboard exercise failed", error);
        return undefined;
      }),
      countCurrentPatientPrescriptions(now).catch((error) => {
        reportServerError("Count dashboard prescriptions failed", error);
        return undefined;
      }),
      readDoseOutcomes(window).catch((error) => {
        reportServerError("Read dashboard medication outcomes failed", error);
        return undefined;
      }),
    ]);
  return { glucose, exercise, currentPrescriptions, doseOutcomes };
}
