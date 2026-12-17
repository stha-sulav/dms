"use server";

import { refresh } from "next/cache";
import { z } from "zod";
import { hasActionOrigin } from "@/features/auth/server/auth-action-origin";
import { reportServerError } from "@/server/report-server-error";
import { markMyNotificationRead } from "./notification-repository";

const failed = {
  message: "Could not mark this notification as read. Try again.",
};

export async function markNotificationRead(
  _state: typeof failed,
  form: FormData,
) {
  const id = z.uuid().safeParse(form.get("id"));
  if (!id.success || !(await hasActionOrigin())) return failed;

  try {
    await markMyNotificationRead(id.data);
  } catch (error) {
    reportServerError("Mark notification read failed", error);
    return failed;
  }

  refresh();
  return { message: "" };
}
