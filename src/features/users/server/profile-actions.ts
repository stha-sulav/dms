"use server";

import { refresh, revalidatePath } from "next/cache";
import { hasActionOrigin } from "@/features/auth/server/auth-action-origin";
import { getCognitoProfileEditor } from "@/features/auth/server/session";
import { validateAuthForm } from "@/features/auth/server/validate-auth-form";
import { getDashboardPath } from "@/features/authorization/role-policy";
import { getPermissionAccess } from "@/features/authorization/server/authorization";
import { readPatientDiagnosisDate } from "@/features/patients/server/patient-profile-repository";
import { cognitoProfileEnabled } from "@/server/config/profile-config";
import { reportServerError } from "@/server/report-server-error";
import { calendarDateInZone } from "@/shared/lib/patient-date-time";
import {
  cognitoProfileSchema,
  type ProfileInput,
  profileSchema,
} from "../schemas/profile-schema";
import { synchronizeCognitoName } from "./cognito-name-projection";
import { updateCognitoProfile } from "./cognito-profile";
import { updateUserProfile } from "./user-repository";

export type ProfileState =
  | { status: "idle" }
  | { status: "saved"; profile: ProfileInput }
  | {
      status: "error";
      message: string;
      fieldErrors?: Partial<
        Record<keyof ProfileInput | "dateOfBirth" | "timezone", string[]>
      >;
    };

const saveFailed = {
  status: "error",
  message: "We couldn’t save your profile. Try again.",
} as const;

function refreshNameViews(role: Parameters<typeof getDashboardPath>[0]) {
  const dashboard = getDashboardPath(role);
  if (dashboard) revalidatePath(dashboard);
  revalidatePath("/admin/users");
  revalidatePath("/admin/users/[id]", "page");
}

export async function submitProfile(
  expectedSubject: string | undefined,
  _previousState: ProfileState,
  formData: FormData,
): Promise<ProfileState> {
  if (!(await hasActionOrigin())) return saveFailed;

  if (cognitoProfileEnabled()) {
    if (!expectedSubject) return saveFailed;
    const editor = await getCognitoProfileEditor(expectedSubject, {
      recoverName: false,
    });
    if (!editor) return saveFailed;
    const parsed = validateAuthForm(
      cognitoProfileSchema(
        calendarDateInZone(editor.profile.zoneinfo ?? "UTC"),
      ),
      formData,
    );
    if (!parsed.success) return parsed.error;
    const { fullName, dateOfBirth, timezone } = parsed.data;
    const nameChanged = fullName !== editor.profile.name;
    try {
      if (
        editor.role === "PATIENT" &&
        dateOfBirth &&
        dateOfBirth !== editor.profile.birthdate
      ) {
        const diagnosis = await readPatientDiagnosisDate(editor.userId);
        if (diagnosis && dateOfBirth > diagnosis)
          return {
            status: "error",
            message: "Check the highlighted field and try again.",
            fieldErrors: {
              dateOfBirth: [
                "Date of birth must be on or before the saved diagnosis date.",
              ],
            },
          };
      }
      const changes = {
        ...(nameChanged && { name: fullName }),
        ...(dateOfBirth !== undefined &&
          dateOfBirth !== (editor.profile.birthdate ?? "") && {
            birthdate: dateOfBirth,
          }),
        ...(timezone !== undefined &&
          timezone !== (editor.profile.zoneinfo ?? "") && {
            zoneinfo: timezone,
          }),
      };
      if (Object.keys(changes).length)
        await updateCognitoProfile(editor.token, changes);
    } catch (error) {
      reportServerError("Save profile failed", error);
      return saveFailed;
    }
    if (nameChanged) {
      await synchronizeCognitoName(
        editor.userId,
        editor.verified,
        editor.token,
        {
          kind: "account-save",
          expectedName: fullName,
        },
      );
      refreshNameViews(editor.role);
    }
    refresh();
    return { status: "saved", profile: { fullName } };
  }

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
  } catch (error) {
    reportServerError("Save profile failed", error);
    return saveFailed;
  }

  refreshNameViews(access.role);
  refresh();
  return { status: "saved", profile: parsed.data };
}
