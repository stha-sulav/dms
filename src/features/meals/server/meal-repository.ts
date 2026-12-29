import "server-only";

import { and, desc, eq, gte, inArray, lt, sql } from "drizzle-orm";
import type { db } from "@/db";
import { mealLogs } from "@/db/schema/meal-logs";
import { patientProfiles } from "@/db/schema/patient-profiles";
import { patientOwnershipScope } from "@/features/authorization/server/patient-record-access";
import type { InstantRange } from "@/shared/lib/patient-date-time";
import type { LogMealNowInput } from "../schemas/meal-schema";

const RECENT_MEAL_LIMIT = 20;

function selectOwnedProfile(
  connection: Pick<typeof db, "select">,
  userId: string,
) {
  return connection
    .select({ id: patientProfiles.id })
    .from(patientProfiles)
    .where(eq(patientProfiles.userId, userId));
}

function ownedMealConditions(
  connection: Pick<typeof db, "select">,
  userId: string,
  mealId: string,
) {
  return and(
    eq(mealLogs.id, mealId),
    inArray(mealLogs.patientId, selectOwnedProfile(connection, userId)),
  );
}

export async function recordMeal(
  userId: string,
  { foodName, mealType, notes, ...nutrition }: LogMealNowInput,
) {
  const { db } = await import("@/db");
  return db.transaction(async (tx) => {
    const [profile] = await selectOwnedProfile(tx, userId).for("update");
    if (!profile) return false;

    const [saved] = await tx
      .insert(mealLogs)
      .values({
        patientId: profile.id,
        foodName,
        mealType,
        notes,
        consumedAt: sql`clock_timestamp()`,
        calories: nutrition.calories ?? null,
        carbohydratesG: nutrition.carbohydratesG ?? null,
        proteinG: nutrition.proteinG ?? null,
        fatG: nutrition.fatG ?? null,
      })
      .returning({ id: mealLogs.id });
    if (!saved) throw new Error("Meal insert affected no rows.");
    return true;
  });
}

export async function readRecentMeals(userId: string, range?: InstantRange) {
  const { db } = await import("@/db");
  const [profile] = await selectOwnedProfile(db, userId);
  if (!profile) return [];

  const ownership = await patientOwnershipScope(
    profile.id,
    "meals:manage-own",
    mealLogs.patientId,
  );
  return db
    .select({
      id: mealLogs.id,
      mealType: mealLogs.mealType,
      foodName: mealLogs.foodName,
      consumedAt: mealLogs.consumedAt,
      calories: mealLogs.calories,
      carbohydratesG: mealLogs.carbohydratesG,
      proteinG: mealLogs.proteinG,
      fatG: mealLogs.fatG,
      notes: mealLogs.notes,
    })
    .from(mealLogs)
    .where(
      range
        ? and(
            ownership,
            gte(mealLogs.consumedAt, range.start),
            lt(mealLogs.consumedAt, range.end),
          )
        : ownership,
    )
    .orderBy(desc(mealLogs.consumedAt), desc(mealLogs.id))
    .limit(RECENT_MEAL_LIMIT);
}

export async function updateMeal(
  userId: string,
  mealId: string,
  meal: LogMealNowInput,
) {
  const { db } = await import("@/db");
  // Drizzle skips undefined keys, so nutrients the client left out stay as saved.
  const [updated] = await db
    .update(mealLogs)
    .set(meal)
    .where(ownedMealConditions(db, userId, mealId))
    .returning({ id: mealLogs.id });
  return updated !== undefined;
}

export async function deleteMeal(userId: string, mealId: string) {
  const { db } = await import("@/db");
  const [meal] = await db
    .delete(mealLogs)
    .where(ownedMealConditions(db, userId, mealId))
    .returning({ id: mealLogs.id });
  return meal !== undefined;
}
