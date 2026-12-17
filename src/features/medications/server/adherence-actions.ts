"use server";

import { revalidatePath } from "next/cache";
import { hasActionOrigin } from "@/features/auth/server/auth-action-origin";
import { requirePermission } from "@/features/authorization/server/authorization";
import { patientPrescriptionsPath } from "@/features/prescriptions/prescription-paths";
import { reportServerError } from "@/server/report-server-error";
import { adherenceSchema } from "../adherence-schema";
import { recordAdherence } from "./adherence-repository";

const saveFailed = {
  status: "error",
  message: "We couldn't save your dose. Try again.",
} as const;

const messages = {
  unavailable:
    "This prescription is unavailable for dose logging. Reload to see your current prescriptions.",
  "future-scheduled-time": "Scheduled dose time must be now or earlier.",
  "future-taken-time": "Time taken must be now or earlier.",
  "scheduled-time-outside-dates":
    "Scheduled dose time must fall within the prescription dates in your account’s time zone.",
  "taken-time-outside-dates":
    "Time taken must fall within the prescription dates in your account’s time zone.",
  duplicate:
    "An entry already exists for this prescription and scheduled time. Check your adherence history.",
} as const;

export async function saveAdherence(input: unknown) {
  if (!(await hasActionOrigin())) return saveFailed;

  try {
    const user = await requirePermission("medication:record-own-adherence");
    const parsed = adherenceSchema.safeParse(input);
    if (!parsed.success)
      return {
        status: "error",
        message: "Check the outcome, dose times, and notes.",
      } as const;
    const result = await recordAdherence(user, parsed.data);
    if (result !== "saved") {
      if (result === "duplicate") revalidatePath(patientPrescriptionsPath);
      return { status: "error", message: messages[result] } as const;
    }
  } catch (error) {
    reportServerError("Save medication adherence failed", error);
    return saveFailed;
  }

  revalidatePath(patientPrescriptionsPath);
  revalidatePath("/patient/dashboard");
  return { status: "saved" } as const;
}
