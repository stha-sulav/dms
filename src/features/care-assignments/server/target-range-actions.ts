"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { hasActionOrigin } from "@/features/auth/server/auth-action-origin";
import { AuthorizationError } from "@/features/authorization/server/authorization";
import { reportServerError } from "@/server/report-server-error";
import { assignedPatientPaths } from "../assigned-patient-types";
import {
  type TargetRangeInput,
  targetRangeSchema,
} from "../schemas/target-range-schema";
import { writeTargetRange } from "./assigned-patient-health";

export type TargetRangeState =
  | { status: "idle" | "saved" }
  | {
      status: "error";
      message: string;
      fieldErrors?: Partial<Record<keyof TargetRangeInput, string[]>>;
    };

const accessDenied = {
  status: "error",
  message: "You do not have access to set targets for this patient.",
} as const;

export async function saveTargetRange(
  _previous: TargetRangeState,
  input: unknown,
): Promise<TargetRangeState> {
  if (!(await hasActionOrigin())) return accessDenied;
  const parsed = targetRangeSchema.safeParse(input);
  if (!parsed.success)
    return {
      status: "error",
      message: "Check the target range and try again.",
      fieldErrors: z.flattenError(parsed.error).fieldErrors,
    };

  try {
    if (!(await writeTargetRange(parsed.data))) return accessDenied;
  } catch (error) {
    if (error instanceof AuthorizationError && error.code !== "unavailable")
      return accessDenied;
    reportServerError("Save glucose target range failed", error);
    return {
      status: "error",
      message: "We could not save the target range. Try again.",
    };
  }

  revalidatePath(`${assignedPatientPaths.DOCTOR}/${parsed.data.patientId}`);
  revalidatePath("/patient/profile");
  return { status: "saved" };
}
