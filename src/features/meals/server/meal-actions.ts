"use server";

import { refresh } from "next/cache";
import { z } from "zod";
import { hasActionOrigin } from "@/features/auth/server/auth-action-origin";
import {
  AuthorizationError,
  requirePermission,
} from "@/features/authorization/server/authorization";
import { reportServerError } from "@/server/report-server-error";
import { type LogMealNowInput, logMealNowSchema } from "../schemas/meal-schema";
import { deleteMeal, recordMeal, updateMeal } from "./meal-repository";

export type MealActionState =
  | { status: "idle" | "saved" }
  | {
      status: "error";
      message: string;
      fieldErrors?: Partial<Record<keyof LogMealNowInput, string[]>>;
    };

const saveFailed = {
  status: "error",
  message: "We couldn't save your meal. Try again.",
} as const;

const deleteFailed = {
  status: "error",
  message: "We couldn't delete your meal. Try again.",
} as const;

const accessFailed = {
  status: "error",
  message: "We couldn't verify your access. Reload this page to continue.",
} as const;

const mealUnavailable = {
  status: "error",
  message:
    "This meal is unavailable. Reload this page to see your recent meals.",
} as const;

const mealIdSchema = z.uuid();

async function saveMeal(
  input: unknown,
  operation: "record-meal" | "edit-meal",
  write: (userId: string, meal: LogMealNowInput) => Promise<boolean>,
  unavailableMessage: string,
): Promise<MealActionState> {
  if (!(await hasActionOrigin())) return saveFailed;

  try {
    const user = await requirePermission("meals:manage-own");
    const parsed = logMealNowSchema.safeParse(input);
    if (!parsed.success)
      return {
        status: "error",
        message: "Check your meal details and try again.",
        fieldErrors: z.flattenError(parsed.error).fieldErrors,
      };

    if (!(await write(user.id, parsed.data)))
      return {
        status: "error",
        message: unavailableMessage,
      };
  } catch (error) {
    if (error instanceof AuthorizationError) {
      return error.code === "unavailable" ? saveFailed : accessFailed;
    }
    reportServerError(operation, error);
    return saveFailed;
  }

  refresh();
  return { status: "saved" };
}

export async function submitMeal(
  _previous: MealActionState,
  input: unknown,
): Promise<MealActionState> {
  return saveMeal(
    input,
    "record-meal",
    recordMeal,
    "Your patient profile is missing. Complete health profile setup or contact support.",
  );
}

export async function submitMealCorrection(
  mealId: unknown,
  _previous: MealActionState,
  input: unknown,
): Promise<MealActionState> {
  return saveMeal(
    input,
    "edit-meal",
    async (userId, meal) => {
      const parsedId = mealIdSchema.safeParse(mealId);
      return parsedId.success && updateMeal(userId, parsedId.data, meal);
    },
    mealUnavailable.message,
  );
}

export async function submitMealDeletion(
  mealId: unknown,
): Promise<{ status: "deleted" } | { status: "error"; message: string }> {
  if (!(await hasActionOrigin())) return deleteFailed;

  try {
    const user = await requirePermission("meals:manage-own");
    const parsedId = mealIdSchema.safeParse(mealId);
    if (!parsedId.success || !(await deleteMeal(user.id, parsedId.data)))
      return mealUnavailable;
  } catch (error) {
    if (error instanceof AuthorizationError)
      return error.code === "unavailable" ? deleteFailed : accessFailed;

    reportServerError("Delete meal failed", error);
    return deleteFailed;
  }

  refresh();
  return { status: "deleted" };
}
