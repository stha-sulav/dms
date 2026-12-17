"use server";

import { refresh } from "next/cache";
import { z } from "zod";
import { hasActionOrigin } from "@/features/auth/server/auth-action-origin";
import {
  AuthorizationError,
  requirePermission,
} from "@/features/authorization/server/authorization";
import { reportServerError } from "@/server/report-server-error";
import {
  type LogExerciseInput,
  logExerciseSchema,
} from "../schemas/exercise-schema";
import {
  deleteExercise,
  recordExercise,
  updateExercise,
} from "./exercise-repository";

export type ExerciseActionState =
  | { status: "idle" | "saved" }
  | {
      status: "error";
      message: string;
      fieldErrors?: Partial<Record<keyof LogExerciseInput, string[]>>;
    };

const saveFailed = {
  status: "error",
  message: "We couldn't save your activity. Try again.",
} as const;

const deleteFailed = {
  status: "error",
  message: "We couldn't delete your activity. Try again.",
} as const;

const accessFailed = {
  status: "error",
  message: "We couldn't verify your access. Reload this page to continue.",
} as const;

const exerciseUnavailable = {
  status: "error",
  message:
    "This activity is unavailable. Reload this page to see your recent activity.",
} as const;

const exerciseIdSchema = z.uuid();

async function saveExercise(
  input: unknown,
  operation: "record-exercise" | "edit-exercise",
  write: (userId: string, exercise: LogExerciseInput) => Promise<boolean>,
  unavailableMessage: string,
): Promise<ExerciseActionState> {
  if (!(await hasActionOrigin())) return saveFailed;

  try {
    const user = await requirePermission("exercise:manage-own");
    const parsed = logExerciseSchema.safeParse(input);
    if (!parsed.success)
      return {
        status: "error",
        message: "Check your activity details and try again.",
        fieldErrors: z.flattenError(parsed.error).fieldErrors,
      };

    if (!(await write(user.id, parsed.data)))
      return { status: "error", message: unavailableMessage };
  } catch (error) {
    if (error instanceof AuthorizationError)
      return error.code === "unavailable" ? saveFailed : accessFailed;

    reportServerError(operation, error);
    return saveFailed;
  }

  refresh();
  return { status: "saved" };
}

export async function submitExercise(
  _previous: ExerciseActionState,
  input: unknown,
): Promise<ExerciseActionState> {
  return saveExercise(
    input,
    "record-exercise",
    recordExercise,
    "Your patient profile is missing. Complete health profile setup or contact support.",
  );
}

export async function submitExerciseCorrection(
  exerciseId: unknown,
  _previous: ExerciseActionState,
  input: unknown,
): Promise<ExerciseActionState> {
  return saveExercise(
    input,
    "edit-exercise",
    async (userId, exercise) => {
      const parsedId = exerciseIdSchema.safeParse(exerciseId);
      return (
        parsedId.success && updateExercise(userId, parsedId.data, exercise)
      );
    },
    exerciseUnavailable.message,
  );
}

export async function submitExerciseDeletion(
  exerciseId: unknown,
): Promise<{ status: "deleted" } | { status: "error"; message: string }> {
  if (!(await hasActionOrigin())) return deleteFailed;

  try {
    const user = await requirePermission("exercise:manage-own");
    const parsedId = exerciseIdSchema.safeParse(exerciseId);
    if (!parsedId.success || !(await deleteExercise(user.id, parsedId.data)))
      return exerciseUnavailable;
  } catch (error) {
    if (error instanceof AuthorizationError)
      return error.code === "unavailable" ? deleteFailed : accessFailed;

    reportServerError("Delete exercise entry failed", error);
    return deleteFailed;
  }

  refresh();
  return { status: "deleted" };
}
