"use server";

import { revalidatePath } from "next/cache";
import { hasActionOrigin } from "@/features/auth/server/auth-action-origin";
import { AuthorizationError } from "@/features/authorization/server/authorization";
import { reportServerError } from "@/server/report-server-error";
import {
  doctorPatientPrescriptionsPath,
  patientPrescriptionsPath,
} from "../prescription-paths";
import { savePrescriptionSchema } from "../prescription-schema";
import { writePrescription } from "./prescription-repository";

const accessFailed = {
  status: "error",
  message: "You do not have access to change this prescription.",
} as const;
const saveFailed = {
  status: "error",
  message:
    "We could not confirm the save. Reload and check the prescription list before trying again.",
} as const;

export async function savePrescription(input: unknown) {
  if (!(await hasActionOrigin())) return accessFailed;
  const parsed = savePrescriptionSchema.safeParse(input);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    return {
      status: "error",
      message:
        issue?.path[0] === "details"
          ? issue.message
          : "Check the prescription details and try again.",
    } as const;
  }

  try {
    const outcome = await writePrescription(parsed.data);
    if (outcome !== "saved") {
      return {
        status: "error",
        message:
          "This prescription or care assignment is unavailable or has changed. Reload the page and try again.",
      } as const;
    }
  } catch (error) {
    if (error instanceof AuthorizationError && error.code !== "unavailable")
      return accessFailed;
    reportServerError("Save prescription failed", error);
    return saveFailed;
  }

  revalidatePath(doctorPatientPrescriptionsPath(parsed.data.patientId));
  revalidatePath(patientPrescriptionsPath);
  revalidatePath("/doctor/dashboard");
  revalidatePath("/patient/dashboard");
  return { status: "saved" } as const;
}
