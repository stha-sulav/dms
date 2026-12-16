"use server";

import { refresh } from "next/cache";
import { hasActionOrigin } from "@/features/auth/server/auth-action-origin";
import { validateAuthForm } from "@/features/auth/server/validate-auth-form";
import { getPermissionAccess } from "@/features/authorization/server/authorization";
import { type ProfileInput, profileSchema } from "../schemas/profile-schema";
import { updateUserProfile } from "./user-repository";

export type ProfileState =
  | { status: "idle" }
  | { status: "saved"; profile: ProfileInput }
  | {
      status: "error";
      message: string;
      fieldErrors?: Partial<Record<keyof ProfileInput, string[]>>;
    };

const saveFailed = {
  status: "error",
  message: "We couldn’t save your profile. Try again.",
} as const;

export async function submitProfile(
  expectedSubject: string | undefined,
  _previousState: ProfileState,
  formData: FormData,
): Promise<ProfileState> {
  if (!(await hasActionOrigin())) return saveFailed;

  const access = await getPermissionAccess("profile:manage-own");
  if (access.status !== "allowed" || access.identity.sub !== expectedSubject)
    return {
      status: "error",
      message: "We couldn’t verify your session. Reload this page to continue.",
    };

  const parsed = validateAuthForm(profileSchema, formData);
  if (!parsed.success) return parsed.error;

  try {
    const updated = await updateUserProfile(
      { id: access.user.id, sub: access.identity.sub },
      parsed.data,
    );
    if (!updated) return saveFailed;
  } catch {
    return saveFailed;
  }

  refresh();
  return { status: "saved", profile: parsed.data };
}
