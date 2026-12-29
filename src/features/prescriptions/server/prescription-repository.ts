import "server-only";

import { and, count, desc, eq, sql } from "drizzle-orm";
import { careAssignments } from "@/db/schema/care-assignments";
import { patientProfiles } from "@/db/schema/patient-profiles";
import { prescriptions } from "@/db/schema/prescriptions";
import { users } from "@/db/schema/users";
import { getPermissionAccess } from "@/features/authorization/server/authorization";
import {
  boundCareAssignmentScope,
  getActiveCareAssignmentBinding,
} from "@/features/authorization/server/patient-record-access";
import {
  activeProviderAssignmentConditions,
  assignmentTimestampUtc,
  lockMatchingParties,
} from "@/features/care-assignments/server/assignment-repository";
import { localPrescriptionDate } from "../prescription-period";
import type { PrescriptionInput } from "../prescription-schema";

const PAGE_SIZE = 20;
const managePrescriptions = "prescriptions:manage-assigned";
const fields = {
  id: prescriptions.id,
  medicationName: prescriptions.medicationName,
  dosage: prescriptions.dosage,
  frequency: prescriptions.frequency,
  instructions: prescriptions.instructions,
  startDate: prescriptions.startDate,
  endDate: prescriptions.endDate,
  status: prescriptions.status,
  version: assignmentTimestampUtc(prescriptions.updatedAt),
  reminderTimes: prescriptions.reminderTimes,
};

function paginated<T>(rows: T[]) {
  return { rows: rows.slice(0, PAGE_SIZE), hasNext: rows.length > PAGE_SIZE };
}

function prescriptionPeriod(today: string) {
  return sql<0 | 1 | 2>`case
    when ${prescriptions.status} <> 'ACTIVE' or ${prescriptions.endDate} < ${today}::date then 2
    when ${prescriptions.startDate} > ${today}::date then 1
    else 0 end`;
}

export async function countCurrentPatientPrescriptions(now: Date) {
  const access = await getPermissionAccess("prescriptions:view-own-applicable");
  if (access.status !== "allowed") return undefined;
  const { db } = await import("@/db");
  const period = prescriptionPeriod(
    localPrescriptionDate(access.user.timezone, now),
  );
  const [row] = await db
    .select({ total: count() })
    .from(prescriptions)
    .innerJoin(patientProfiles, eq(patientProfiles.id, prescriptions.patientId))
    .where(and(eq(patientProfiles.userId, access.user.id), eq(period, 0)));
  return row.total;
}

export async function readPatientPrescriptions(page: number) {
  const access = await getPermissionAccess("prescriptions:view-own-applicable");
  if (access.status !== "allowed") return access;
  const { db } = await import("@/db");
  const period = prescriptionPeriod(
    localPrescriptionDate(access.user.timezone),
  );
  const rows = await db
    .select({ ...fields, prescriber: users.fullName, period })
    .from(prescriptions)
    .innerJoin(users, eq(users.id, prescriptions.doctorId))
    .innerJoin(patientProfiles, eq(patientProfiles.id, prescriptions.patientId))
    .where(eq(patientProfiles.userId, access.user.id))
    .orderBy(period, desc(prescriptions.startDate), desc(prescriptions.id))
    .limit(PAGE_SIZE + 1)
    .offset((page - 1) * PAGE_SIZE);
  return { status: "ready", ...paginated(rows) } as const;
}

export async function readDoctorPrescriptions(patientId: string, page: number) {
  const binding = await getActiveCareAssignmentBinding(
    patientId,
    managePrescriptions,
  );
  const { db } = await import("@/db");
  const [patient] = await db
    .select({ name: users.fullName })
    .from(patientProfiles)
    .innerJoin(users, eq(users.id, patientProfiles.userId))
    .where(boundCareAssignmentScope(binding, patientProfiles.id));
  if (!patient) return { status: "forbidden" } as const;

  const rows = await db
    .select(fields)
    .from(prescriptions)
    .where(
      and(
        eq(prescriptions.doctorId, binding.provider.userId),
        boundCareAssignmentScope(binding, prescriptions.patientId),
      ),
    )
    .orderBy(desc(prescriptions.startDate), desc(prescriptions.id))
    .limit(PAGE_SIZE + 1)
    .offset((page - 1) * PAGE_SIZE);
  return { status: "ready", patient, ...paginated(rows) } as const;
}

export type PrescriptionDetails = Extract<
  Awaited<ReturnType<typeof readDoctorPrescriptions>>,
  { status: "ready" }
>["rows"][number];

export async function writePrescription(input: PrescriptionInput) {
  const binding = await getActiveCareAssignmentBinding(
    input.patientId,
    managePrescriptions,
  );
  const { db } = await import("@/db");

  return db.transaction(async (tx) => {
    if (!(await lockMatchingParties(tx, binding))) return "unavailable-record";

    // Revocation updates this row. Keep its lock through the prescription write.
    const [assignment] = await tx
      .select({ id: careAssignments.id })
      .from(careAssignments)
      .where(
        and(
          ...activeProviderAssignmentConditions(
            binding.provider.userId,
            binding.careScope,
          ),
          boundCareAssignmentScope(binding, careAssignments.patientId),
        ),
      )
      .for("share");
    if (!assignment) return "unavailable-record";

    if (input.operation === "create") {
      const [created] = await tx
        .insert(prescriptions)
        .values({
          ...input.details,
          doctorId: binding.provider.userId,
          patientId: binding.patientProfileId,
        })
        .returning({ id: prescriptions.id });
      if (!created) throw new Error("Missing prescription insert result");
      return "saved";
    }

    const [updated] = await tx
      .update(prescriptions)
      .set({ ...input.details, status: input.status })
      .where(
        and(
          eq(prescriptions.id, input.prescriptionId),
          eq(prescriptions.doctorId, binding.provider.userId),
          boundCareAssignmentScope(binding, prescriptions.patientId),
          eq(prescriptions.status, "ACTIVE"),
          sql`${prescriptions.updatedAt} = ${input.version}::timestamptz`,
        ),
      )
      .returning({ id: prescriptions.id });
    return updated ? "saved" : "unavailable-record";
  });
}
