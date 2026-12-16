"use server";

import { refresh, revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { hasActionOrigin } from "@/features/auth/server/auth-action-origin";
import type { PatientProfileErrors } from "../schemas/patient-profile-schema";
import type { HealthProfile } from "./patient-profile-repository";
import {
  completeOwnPatientOnboarding,
  updateOwnPatientHealthProfile,
} from "./patient-profile-service";

export type PatientProfileActionState =
  | { status: "idle" }
  | { status: "saved"; profile: HealthProfile }
  | { status: "error"; message: string; fieldErrors?: PatientProfileErrors };

const saveFailed = {
  status: "error",
  message: "We couldn't save your health profile. Try again.",
} as const;

function errorState(
  result: Exclude<
    Awaited<ReturnType<typeof completeOwnPatientOnboarding>>,
    { status: "saved" }
  >,
): PatientProfileActionState {
  switch (result.status) {
    case "denied":
      return {
        status: "error",
        message:
          "We couldn't verify your access. Reload this page to continue.",
      };
    case "invalid":
      return {
        status: "error",
        message: "Check your health profile information and try again.",
        fieldErrors: result.fieldErrors,
      };
    case "needs-onboarding":
      return {
        status: "error",
        message: "Complete health profile setup before editing your profile.",
      };
    case "unavailable":
      return saveFailed;
  }
}

export async function submitPatientOnboarding(
  _previous: PatientProfileActionState,
  draft: unknown,
): Promise<PatientProfileActionState> {
  if (!(await hasActionOrigin())) return saveFailed;
  const result = await completeOwnPatientOnboarding(draft);
  if (result.status !== "saved") return errorState(result);

  revalidatePath("/patient/dashboard");
  revalidatePath("/patient/profile");
  redirect("/patient/profile");
}

export async function submitPatientProfile(
  _previous: PatientProfileActionState,
  changes: unknown,
): Promise<PatientProfileActionState> {
  if (!(await hasActionOrigin())) return saveFailed;
  const result = await updateOwnPatientHealthProfile(changes);
  if (result.status !== "saved") return errorState(result);

  refresh();
  return { status: "saved", profile: result.profile };
}
