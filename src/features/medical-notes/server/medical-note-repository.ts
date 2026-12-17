import "server-only";

import { and, desc, eq } from "drizzle-orm";
import { careAssignments } from "@/db/schema/care-assignments";
import { medicalNotes } from "@/db/schema/medical-notes";
import { patientProfiles } from "@/db/schema/patient-profiles";
import { users } from "@/db/schema/users";
import { getPermissionAccess } from "@/features/authorization/server/authorization";
import {
  boundCareAssignmentScope,
  getActiveCareAssignmentBinding,
} from "@/features/authorization/server/patient-record-access";
import {
  activeProviderAssignmentConditions,
  lockMatchingParties,
} from "@/features/care-assignments/server/assignment-repository";
import type { MedicalNoteInput } from "../medical-note-schema";

const PAGE_SIZE = 20;
export const manageMedicalNotes = "medical-feedback:provide-assigned";
const fields = {
  id: medicalNotes.id,
  title: medicalNotes.title,
  content: medicalNotes.content,
  createdAt: medicalNotes.createdAt,
  author: users.fullName,
};

function paginate<T>(rows: T[]) {
  return { rows: rows.slice(0, PAGE_SIZE), hasNext: rows.length > PAGE_SIZE };
}

export async function readPatientMedicalFeedback(page: number) {
  const access = await getPermissionAccess("medical-feedback:view-own-visible");
  if (access.status !== "allowed") return access;

  const { db } = await import("@/db");
  const rows = await db
    .select(fields)
    .from(medicalNotes)
    .innerJoin(users, eq(users.id, medicalNotes.providerId))
    .innerJoin(patientProfiles, eq(patientProfiles.id, medicalNotes.patientId))
    .where(
      and(
        eq(patientProfiles.userId, access.user.id),
        eq(medicalNotes.visibleToPatient, true),
      ),
    )
    .orderBy(desc(medicalNotes.createdAt), desc(medicalNotes.id))
    .limit(PAGE_SIZE + 1)
    .offset((page - 1) * PAGE_SIZE);

  return { status: "ready", ...paginate(rows) } as const;
}

export async function readDoctorMedicalNotes(patientId: string, page: number) {
  const binding = await getActiveCareAssignmentBinding(
    patientId,
    manageMedicalNotes,
  );
  const { db } = await import("@/db");
  const [patient] = await db
    .select({ name: users.fullName })
    .from(patientProfiles)
    .innerJoin(users, eq(users.id, patientProfiles.userId))
    .where(boundCareAssignmentScope(binding, patientProfiles.id));
  if (!patient) return { status: "forbidden" } as const;

  const rows = await db
    .select({ ...fields, visibleToPatient: medicalNotes.visibleToPatient })
    .from(medicalNotes)
    .innerJoin(users, eq(users.id, medicalNotes.providerId))
    .where(
      and(
        eq(medicalNotes.providerId, binding.provider.userId),
        boundCareAssignmentScope(binding, medicalNotes.patientId),
      ),
    )
    .orderBy(desc(medicalNotes.createdAt), desc(medicalNotes.id))
    .limit(PAGE_SIZE + 1)
    .offset((page - 1) * PAGE_SIZE);

  return { status: "ready", patient, ...paginate(rows) } as const;
}

export async function writeMedicalNote(input: MedicalNoteInput) {
  const binding = await getActiveCareAssignmentBinding(
    input.patientId,
    manageMedicalNotes,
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

    const [created] = await tx
      .insert(medicalNotes)
      .values({
        patientId: binding.patientProfileId,
        providerId: binding.provider.userId,
        title: input.title,
        content: input.content,
        visibleToPatient: input.audience === "patient",
      })
      .returning({ id: medicalNotes.id });
    if (!created) throw new Error("Missing medical note insert result");
    return true;
  });
}
