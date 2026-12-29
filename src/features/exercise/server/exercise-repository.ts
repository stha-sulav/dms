import "server-only";

import { and, desc, eq, gte, inArray, lt, sql } from "drizzle-orm";
import type { db } from "@/db";
import { exerciseLogs } from "@/db/schema/exercise-logs";
import { patientProfiles } from "@/db/schema/patient-profiles";
import { patientOwnershipScope } from "@/features/authorization/server/patient-record-access";
import type { InstantRange } from "@/shared/lib/patient-date-time";
import type { LogExerciseInput } from "../schemas/exercise-schema";

const RECENT_EXERCISE_LIMIT = 20;

function selectOwnedProfile(
  connection: Pick<typeof db, "select">,
  userId: string,
) {
  return connection
    .select({ id: patientProfiles.id })
    .from(patientProfiles)
    .where(eq(patientProfiles.userId, userId));
}

function ownedExerciseConditions(
  connection: Pick<typeof db, "select">,
  userId: string,
  exerciseId: string,
) {
  return and(
    eq(exerciseLogs.id, exerciseId),
    inArray(exerciseLogs.patientId, selectOwnedProfile(connection, userId)),
  );
}

export async function recordExercise(
  userId: string,
  {
    activityName,
    durationMinutes,
    intensity,
    notes,
    caloriesBurned,
  }: LogExerciseInput,
) {
  const { db } = await import("@/db");
  return db.transaction(async (tx) => {
    const [profile] = await selectOwnedProfile(tx, userId).for("update");
    if (!profile) return false;

    const [saved] = await tx
      .insert(exerciseLogs)
      .values({
        patientId: profile.id,
        activityName,
        durationMinutes,
        intensity,
        caloriesBurned: caloriesBurned ?? null,
        performedAt: sql`clock_timestamp()`,
        notes,
      })
      .returning({ id: exerciseLogs.id });
    if (!saved) throw new Error("Exercise insert affected no rows.");
    return true;
  });
}

export async function readRecentExercise(userId: string, range?: InstantRange) {
  const { db } = await import("@/db");
  const [profile] = await selectOwnedProfile(db, userId);
  if (!profile) return [];

  const ownership = await patientOwnershipScope(
    profile.id,
    "exercise:manage-own",
    exerciseLogs.patientId,
  );
  return db
    .select({
      id: exerciseLogs.id,
      activityName: exerciseLogs.activityName,
      durationMinutes: exerciseLogs.durationMinutes,
      intensity: exerciseLogs.intensity,
      performedAt: exerciseLogs.performedAt,
      notes: exerciseLogs.notes,
      caloriesBurned: exerciseLogs.caloriesBurned,
    })
    .from(exerciseLogs)
    .where(
      range
        ? and(
            ownership,
            gte(exerciseLogs.performedAt, range.start),
            lt(exerciseLogs.performedAt, range.end),
          )
        : ownership,
    )
    .orderBy(desc(exerciseLogs.performedAt), desc(exerciseLogs.id))
    .limit(RECENT_EXERCISE_LIMIT);
}

export async function updateExercise(
  userId: string,
  exerciseId: string,
  exercise: LogExerciseInput,
) {
  const { db } = await import("@/db");
  // Drizzle skips undefined keys, so a left-out caloriesBurned stays as saved.
  const [updated] = await db
    .update(exerciseLogs)
    .set(exercise)
    .where(ownedExerciseConditions(db, userId, exerciseId))
    .returning({ id: exerciseLogs.id });
  return updated !== undefined;
}

export async function deleteExercise(userId: string, exerciseId: string) {
  const { db } = await import("@/db");
  const [deleted] = await db
    .delete(exerciseLogs)
    .where(ownedExerciseConditions(db, userId, exerciseId))
    .returning({ id: exerciseLogs.id });
  return deleted !== undefined;
}
