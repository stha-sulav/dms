"use server";

import { refresh } from "next/cache";
import { z } from "zod";
import { hasActionOrigin } from "@/features/auth/server/auth-action-origin";
import {
  AuthorizationError,
  requirePermission,
} from "@/features/authorization/server/authorization";
import {
  type GlucoseReadingInput,
  glucoseReadingSchema,
} from "../schemas/glucose-reading-schema";
import {
  deleteGlucoseReading,
  recordGlucoseReading,
  updateGlucoseReading,
} from "./glucose-repository";

export type GlucoseActionState =
  | { status: "idle" | "saved" }
  | {
      status: "error";
      message: string;
      fieldErrors?: Partial<Record<keyof GlucoseReadingInput, string[]>>;
    };

const saveFailed = {
  status: "error",
  message: "We couldn't save your reading. Try again.",
} as const;

const deleteFailed = {
  status: "error",
  message: "We couldn't delete your reading. Try again.",
} as const;

const accessFailed = {
  status: "error",
  message: "We couldn't verify your access. Reload this page to continue.",
} as const;

const readingUnavailable = {
  status: "error",
  message:
    "This reading is unavailable. Reload this page to see your recent readings.",
} as const;

const readingIdSchema = z.uuid();

async function saveGlucoseReading(
  input: unknown,
  operation: "record-reading" | "edit-reading",
  write: (userId: string, reading: GlucoseReadingInput) => Promise<boolean>,
  unavailableMessage: string,
): Promise<GlucoseActionState> {
  if (!(await hasActionOrigin())) return saveFailed;

  try {
    const user = await requirePermission("glucose:manage-own");
    const parsed = glucoseReadingSchema.safeParse(input);
    if (!parsed.success)
      return {
        status: "error",
        message: "Check your reading and try again.",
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
    console.warn("Glucose reading storage unavailable", { operation });
    return saveFailed;
  }

  refresh();
  return { status: "saved" };
}

export async function submitGlucoseReading(
  _previous: GlucoseActionState,
  input: unknown,
): Promise<GlucoseActionState> {
  return saveGlucoseReading(
    input,
    "record-reading",
    recordGlucoseReading,
    "Your patient profile is missing. Complete health profile setup or contact support.",
  );
}

export async function submitGlucoseCorrection(
  readingId: unknown,
  _previous: GlucoseActionState,
  input: unknown,
): Promise<GlucoseActionState> {
  return saveGlucoseReading(
    input,
    "edit-reading",
    async (userId, reading) => {
      const parsedId = readingIdSchema.safeParse(readingId);
      return (
        parsedId.success && updateGlucoseReading(userId, parsedId.data, reading)
      );
    },
    readingUnavailable.message,
  );
}

export async function submitGlucoseDeletion(
  readingId: unknown,
): Promise<{ status: "deleted" } | { status: "error"; message: string }> {
  if (!(await hasActionOrigin())) return deleteFailed;

  try {
    const user = await requirePermission("glucose:manage-own");
    const parsedId = readingIdSchema.safeParse(readingId);
    if (
      !parsedId.success ||
      !(await deleteGlucoseReading(user.id, parsedId.data))
    )
      return readingUnavailable;
  } catch (error) {
    if (error instanceof AuthorizationError)
      return error.code === "unavailable" ? deleteFailed : accessFailed;

    console.warn("Glucose reading storage unavailable", {
      operation: "delete-reading",
    });
    return deleteFailed;
  }

  refresh();
  return { status: "deleted" };
}
