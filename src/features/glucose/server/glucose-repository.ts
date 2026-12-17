import "server-only";

import { and, desc, eq, gte, inArray, lt, sql } from "drizzle-orm";
import type { db } from "@/db";
import { glucoseReadings } from "@/db/schema/glucose-readings";
import { patientProfiles } from "@/db/schema/patient-profiles";
import { patientOwnershipScope } from "@/features/authorization/server/patient-record-access";
import type { InstantRange } from "@/shared/lib/patient-date-time";
import type { GlucoseReadingInput } from "../schemas/glucose-reading-schema";

const RECENT_READING_LIMIT = 20;

function selectOwnedProfile(
  connection: Pick<typeof db, "select">,
  userId: string,
) {
  return connection
    .select({ id: patientProfiles.id })
    .from(patientProfiles)
    .where(eq(patientProfiles.userId, userId));
}

function ownedReadingConditions(
  connection: Pick<typeof db, "select">,
  userId: string,
  readingId: string,
) {
  return and(
    eq(glucoseReadings.id, readingId),
    inArray(glucoseReadings.patientId, selectOwnedProfile(connection, userId)),
  );
}

export async function recordGlucoseReading(
  userId: string,
  { glucoseMgDl, context, notes }: GlucoseReadingInput,
) {
  const { db } = await import("@/db");
  return db.transaction(async (tx) => {
    const [profile] = await selectOwnedProfile(tx, userId).for("update");
    if (!profile) return false;

    const [reading] = await tx
      .insert(glucoseReadings)
      .values({
        patientId: profile.id,
        glucoseMgDl,
        context,
        notes,
        measuredAt: sql`clock_timestamp()`,
      })
      .returning({ id: glucoseReadings.id });
    if (!reading) throw new Error("Glucose insert affected no rows.");
    return true;
  });
}

export async function readRecentGlucose(userId: string, range?: InstantRange) {
  const { db } = await import("@/db");
  const [profile] = await selectOwnedProfile(db, userId);
  if (!profile) return [];

  const ownership = await patientOwnershipScope(
    profile.id,
    "glucose:manage-own",
    glucoseReadings.patientId,
  );
  return db
    .select({
      id: glucoseReadings.id,
      glucoseMgDl: glucoseReadings.glucoseMgDl,
      context: glucoseReadings.context,
      measuredAt: glucoseReadings.measuredAt,
      notes: glucoseReadings.notes,
    })
    .from(glucoseReadings)
    .where(
      range
        ? and(
            ownership,
            gte(glucoseReadings.measuredAt, range.start),
            lt(glucoseReadings.measuredAt, range.end),
          )
        : ownership,
    )
    .orderBy(desc(glucoseReadings.measuredAt), desc(glucoseReadings.id))
    .limit(RECENT_READING_LIMIT);
}

export async function updateGlucoseReading(
  userId: string,
  readingId: string,
  { glucoseMgDl, context, notes }: GlucoseReadingInput,
) {
  const { db } = await import("@/db");
  const [reading] = await db
    .update(glucoseReadings)
    .set({ glucoseMgDl, context, notes })
    .where(ownedReadingConditions(db, userId, readingId))
    .returning({ id: glucoseReadings.id });
  return reading !== undefined;
}

export async function deleteGlucoseReading(userId: string, readingId: string) {
  const { db } = await import("@/db");
  const [reading] = await db
    .delete(glucoseReadings)
    .where(ownedReadingConditions(db, userId, readingId))
    .returning({ id: glucoseReadings.id });
  return reading !== undefined;
}
