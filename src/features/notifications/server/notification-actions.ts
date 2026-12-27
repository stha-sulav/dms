"use server";

import { z } from "zod";
import { hasActionOrigin } from "@/features/auth/server/auth-action-origin";
import { AuthorizationError } from "@/features/authorization/server/authorization";
import { reportServerError } from "@/server/report-server-error";
import { updateMyNotifications } from "./notification-repository";

const changeSchema = z.discriminatedUnion("type", [
  z.strictObject({ type: z.literal("read"), id: z.uuid() }),
  z.strictObject({ type: z.literal("read-all") }),
  z.strictObject({ type: z.literal("dismiss"), id: z.uuid() }),
]);

export async function changeNotification(input: unknown) {
  const change = changeSchema.safeParse(input);
  if (!change.success || !(await hasActionOrigin())) return false;
  try {
    return await updateMyNotifications(change.data);
  } catch (error) {
    if (!(error instanceof AuthorizationError)) {
      reportServerError("Notification update failed", error);
    }
    return false;
  }
}
