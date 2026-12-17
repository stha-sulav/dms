import "server-only";

import { and, desc, eq, gte, lt } from "drizzle-orm";
import { medicationLogs } from "@/db/schema/medication-logs";
import { patientProfiles } from "@/db/schema/patient-profiles";
import { prescriptions } from "@/db/schema/prescriptions";
import { users } from "@/db/schema/users";
import { getPermissionAccess } from "@/features/authorization/server/authorization";
import {
  calendarDateInZone,
  type InstantRange,
} from "@/shared/lib/patient-date-time";
import type { AdherenceInput } from "../adherence-schema";

const PAGE_SIZE = 20;

export async function readAdherenceHistory(page: number, range?: InstantRange) {
  const access = await getPermissionAccess("medication:record-own-adherence");
  if (access.status !== "allowed") return access;
  const { db } = await import("@/db");
  const rows = await db
    .select({
      id: medicationLogs.id,
      prescriptionId: medicationLogs.prescriptionId,
      medicationName: prescriptions.medicationName,
      dosage: prescriptions.dosage,
      frequency: prescriptions.frequency,
      prescriber: users.fullName,
      startDate: prescriptions.startDate,
      scheduledAt: medicationLogs.scheduledAt,
      takenAt: medicationLogs.takenAt,
      status: medicationLogs.status,
      notes: medicationLogs.notes,
      createdAt: medicationLogs.createdAt,
    })
    .from(medicationLogs)
    .innerJoin(
      prescriptions,
      eq(prescriptions.id, medicationLogs.prescriptionId),
    )
    .innerJoin(patientProfiles, eq(patientProfiles.id, prescriptions.patientId))
    .innerJoin(users, eq(users.id, prescriptions.doctorId))
    .where(
      and(
        eq(patientProfiles.userId, access.user.id),
        range && gte(medicationLogs.scheduledAt, range.start),
        range && lt(medicationLogs.scheduledAt, range.end),
      ),
    )
    .orderBy(desc(medicationLogs.createdAt), desc(medicationLogs.id))
    .limit(PAGE_SIZE + 1)
    .offset((page - 1) * PAGE_SIZE);
  return {
    status: "ready",
    rows: rows.slice(0, PAGE_SIZE),
    hasNext: rows.length > PAGE_SIZE,
  } as const;
}

export async function recordAdherence(
  user: { id: string; timezone: string },
  input: AdherenceInput,
) {
  const takenAt = input.status === "TAKEN" ? input.takenAt : null;
  const { db } = await import("@/db");

  return db.transaction(async (tx) => {
    const [profile] = await tx
      .select({ id: patientProfiles.id })
      .from(patientProfiles)
      .where(eq(patientProfiles.userId, user.id))
      .for("share");
    if (!profile) return "unavailable";

    // A concurrent prescription update must finish before this check or wait until the dose is saved.
    const [prescription] = await tx
      .select({
        id: prescriptions.id,
        status: prescriptions.status,
        startDate: prescriptions.startDate,
        endDate: prescriptions.endDate,
      })
      .from(prescriptions)
      .where(
        and(
          eq(prescriptions.id, input.prescriptionId),
          eq(prescriptions.patientId, profile.id),
        ),
      )
      .for("share");
    if (!prescription || prescription.status !== "ACTIVE") return "unavailable";

    const now = new Date();
    const today = calendarDateInZone(user.timezone, now);
    const withinDates = (date: string) =>
      prescription.startDate <= date &&
      (prescription.endDate === null || date <= prescription.endDate);
    if (!withinDates(today)) return "unavailable";
    if (input.scheduledAt > now) return "future-scheduled-time";
    if (takenAt && takenAt > now) return "future-taken-time";
    if (!withinDates(calendarDateInZone(user.timezone, input.scheduledAt)))
      return "scheduled-time-outside-dates";
    if (takenAt && !withinDates(calendarDateInZone(user.timezone, takenAt)))
      return "taken-time-outside-dates";

    const [saved] = await tx
      .insert(medicationLogs)
      .values({
        prescriptionId: prescription.id,
        scheduledAt: input.scheduledAt,
        takenAt,
        status: input.status,
        notes: input.notes,
      })
      .onConflictDoNothing({
        target: [medicationLogs.prescriptionId, medicationLogs.scheduledAt],
      })
      .returning({ id: medicationLogs.id });
    return saved ? "saved" : "duplicate";
  });
}
