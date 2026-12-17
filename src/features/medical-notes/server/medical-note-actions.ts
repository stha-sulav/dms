"use server";

import { revalidatePath } from "next/cache";
import { hasActionOrigin } from "@/features/auth/server/auth-action-origin";
import { AuthorizationError } from "@/features/authorization/server/authorization";
import { reportServerError } from "@/server/report-server-error";
import {
  doctorPatientMedicalNotesPath,
  patientMedicalFeedbackPath,
} from "../medical-note-paths";
import { medicalNoteSchema } from "../medical-note-schema";
import { writeMedicalNote } from "./medical-note-repository";

const accessDenied = {
  status: "error",
  message: "You do not have access to save a note for this patient.",
} as const;

export async function saveMedicalNote(input: unknown) {
  if (!(await hasActionOrigin())) return accessDenied;
  const parsed = medicalNoteSchema.safeParse(input);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    return {
      status: "error",
      message:
        issue?.path[0] === "title" || issue?.path[0] === "content"
          ? issue.message
          : "Check the note details and audience, then try again.",
    } as const;
  }

  try {
    if (!(await writeMedicalNote(parsed.data))) return accessDenied;
    revalidatePath(doctorPatientMedicalNotesPath(parsed.data.patientId));
    if (parsed.data.audience === "patient") {
      revalidatePath(patientMedicalFeedbackPath);
    }
    return { status: "saved" } as const;
  } catch (error) {
    if (error instanceof AuthorizationError && error.code !== "unavailable")
      return accessDenied;
    reportServerError("Save medical note failed", error);
    return {
      status: "error",
      message:
        "We could not confirm the save. Reload and check the history before trying again.",
    } as const;
  }
}
