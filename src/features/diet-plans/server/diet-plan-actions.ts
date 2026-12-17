"use server";

import { revalidatePath } from "next/cache";
import { hasActionOrigin } from "@/features/auth/server/auth-action-origin";
import { AuthorizationError } from "@/features/authorization/server/authorization";
import { reportServerError } from "@/server/report-server-error";
import {
  assignedPatientDietPlansPath,
  patientDietPlansPath,
} from "../diet-plan-paths";
import { saveDietPlanSchema } from "../diet-plan-schema";
import { writeDietPlan } from "./diet-plan-repository";

type SaveDietPlanResult =
  | { status: "saved" }
  | {
      status: "error";
      message: string;
      fieldErrors?: Partial<Record<string, string>>;
    };

const denied = {
  status: "error",
  message: "You do not have access to change this diet plan.",
} as const;
const uncertain = {
  status: "error",
  message:
    "We could not confirm the save. Reload and check the plan before trying again.",
} as const;

export async function saveDietPlan(
  input: unknown,
): Promise<SaveDietPlanResult> {
  if (!(await hasActionOrigin())) return denied;
  const parsed = saveDietPlanSchema.safeParse(input);
  if (!parsed.success) {
    const issues = parsed.error.issues;
    const issue = issues[0];
    const path = issue?.path;
    const fieldErrors: Partial<Record<string, string>> = {};
    for (const { path, message } of issues) {
      fieldErrors[path.join(".")] ??= message;
    }
    let message = "Check the diet plan fields and try again.";
    if (path?.[0] === "details" || path?.[0] === "items") {
      message = issue.message;
      if (path[0] === "items" && typeof path[1] === "number")
        message = `Meal item ${path[1] + 1}. ${message}`;
    }
    return { status: "error", message, fieldErrors };
  }

  try {
    if ((await writeDietPlan(parsed.data)) !== "saved")
      return {
        status: "error",
        message:
          "The plan, meal item, or care assignment is unavailable or has changed. Reload and try again.",
      } as const;
    revalidatePath(assignedPatientDietPlansPath(parsed.data.patientId));
    revalidatePath(patientDietPlansPath);
    revalidatePath("/nutritionist/dashboard");
    return { status: "saved" } as const;
  } catch (error) {
    if (error instanceof AuthorizationError && error.code !== "unavailable")
      return denied;
    reportServerError("Save diet plan failed", error);
    return uncertain;
  }
}
