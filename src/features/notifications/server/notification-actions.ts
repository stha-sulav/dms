"use server";

import { refresh } from "next/cache";
import { z } from "zod";
import { hasActionOrigin } from "@/features/auth/server/auth-action-origin";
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
  } catch {
    return failed;
  }

  refresh();
  return { message: "" };
}
