"use server";

import { randomUUID } from "node:crypto";
import { refresh } from "next/cache";
import { hasActionOrigin } from "@/features/auth/server/auth-action-origin";
import { getAcceptedCognitoUser } from "@/features/auth/server/cognito-access";
import { getCognitoProfileEditor } from "@/features/auth/server/session";
import { getPermissionAccess } from "@/features/authorization/server/authorization";
import { getCognitoErrorCode } from "@/server/aws/cognito-error-code";
import {
  ProfilePhotoStorageError,
  putProfilePhoto,
} from "@/server/aws/profile-photo-storage";
import {
  asyncPhotoStateEnabled,
  asyncPhotoWritesEnabled,
} from "@/server/aws/task2-api";
import { cognitoProfileEnabled } from "@/server/config/profile-config";
import { reportServerError } from "@/server/report-server-error";
import { isUuid } from "../../../../aws/task2-shared/assertions.mjs";
import { pictureReference } from "../profile-picture-reference";
import { readPhotoState } from "./async-photo-repository";
import {
  authorizeAsyncPhoto,
  checkAsyncPhoto,
  clearAsyncPhoto,
  startAsyncPhoto,
} from "./async-photo-workflow";
import { readCognitoProfile, updateCognitoProfile } from "./cognito-profile";
import { ownedCognitoPhotoKey } from "./profile-photo-display";
import { normalizeProfilePhoto } from "./profile-photo-image";
import {
  changeProfilePhoto,
  withProfilePhotoOwner,
} from "./profile-photo-repository";

export type ProfilePhotoState =
  | { status: "idle" }
  | { status: "saved" | "error" | "processing"; message: string };

export async function authorizeProfilePhoto(
  expectedSubject: string,
  request: unknown,
) {
  const unavailable = {
    status: "error",
    message: "Could not authorize your upload. Try again.",
  } as const;
  if (!asyncPhotoWritesEnabled() || !(await hasActionOrigin()))
    return unavailable;
  try {
    const access = await getPermissionAccess("profile:manage-own", {
      requireEnabled: true,
    });
    if (access.status !== "allowed" || access.identity.sub !== expectedSubject)
      return unavailable;
    return await authorizeAsyncPhoto(access.user.id, expectedSubject, request);
  } catch (error) {
    reportServerError("Profile picture authorization failed", error);
    return unavailable;
  }
}

type PhotoStage =
  | "validate-image"
  | "s3-upload"
  | "profile-record"
  | "cognito-read"
  | "cognito-write";

export async function submitProfilePhoto(
  expectedSubject: string,
  expectedKey: string | null,
  _previous: ProfilePhotoState,
  form: FormData,
  expectedPicture?: string,
): Promise<ProfilePhotoState> {
  const couldNotSave = {
    status: "error",
    message: "Could not update your profile picture. Try again.",
  } as const;
  if (!(await hasActionOrigin())) return couldNotSave;
  const intents = form.getAll("intent");
  const [intent] = intents;
  if (intents.length !== 1) return couldNotSave;
  if (asyncPhotoStateEnabled()) {
    try {
      const access = await getPermissionAccess("profile:manage-own", {
        requireEnabled: true,
      });
      if (
        access.status !== "allowed" ||
        access.identity.sub !== expectedSubject
      )
        return couldNotSave;
      const userId = access.user.id;
      if (asyncPhotoWritesEnabled()) {
        const files = form.getAll("photo");
        const checks = form.getAll("uploadId");
        const [uploadId] = checks;
        if (
          intent === "check" &&
          checks.length > 0 &&
          (checks.length !== 1 ||
            typeof uploadId !== "string" ||
            !isUuid(uploadId))
        )
          return couldNotSave;
        const result =
          intent === "remove"
            ? await clearAsyncPhoto(userId, expectedSubject)
            : intent === "check"
              ? await checkAsyncPhoto(
                  userId,
                  expectedSubject,
                  typeof uploadId === "string" ? uploadId : undefined,
                )
              : intent === "save" && files.length === 1
                ? await startAsyncPhoto(userId, expectedSubject, files[0])
                : couldNotSave;
        if (result.status !== "processing") refresh();
        return result;
      }
      if (await readPhotoState(userId))
        return {
          status: "error",
          message: "Picture updates are temporarily paused.",
        };
    } catch (error) {
      reportServerError("Asynchronous profile picture update failed", error);
      return couldNotSave;
    }
  }
  if (intent !== "save" && intent !== "remove") return couldNotSave;
  const enabled = cognitoProfileEnabled();
  const editor = enabled
    ? await getCognitoProfileEditor(expectedSubject)
    : undefined;
  const legacy = enabled
    ? undefined
    : await getPermissionAccess("profile:manage-own");
  const id =
    editor?.userId ??
    (legacy?.status === "allowed" && legacy.identity.sub === expectedSubject
      ? legacy.user.id
      : undefined);
  if (!id)
    return {
      status: "error",
      message: "Could not verify your session. Reload Account and try again.",
    };

  let stage: PhotoStage = "validate-image";
  try {
    let key: string | null = null;
    if (intent === "save") {
      const files = form.getAll("photo");
      const image =
        files.length === 1 ? await normalizeProfilePhoto(files[0]) : undefined;
      if (!image)
        return {
          status: "error",
          message: "Choose a JPEG, PNG, or WebP image up to 768 KiB.",
        };
      key = `profile-photos/${id}/${randomUUID()}.webp`;
      stage = "s3-upload";
      await putProfilePhoto(key, image);
    }

    // Keys are write-once. Only the photo that was on the account form can be replaced.
    stage = "profile-record";
    const updated = editor
      ? await withProfilePhotoOwner(id, expectedSubject, async () => {
          stage = "cognito-read";
          const current = await getAcceptedCognitoUser(
            editor.verified,
            editor.token,
          );
          if (current.status !== "accepted")
            throw new Error("Could not read the current Cognito picture.");
          const { picture } = readCognitoProfile(current.attributes);
          if (
            picture !== expectedPicture ||
            ownedCognitoPhotoKey(id, picture) !== expectedKey
          )
            return false;
          const reference = key
            ? pictureReference(process.env.AWS_STORAGE_BUCKET, id, key)
            : "";
          if (reference === undefined) return false;
          stage = "cognito-write";
          await updateCognitoProfile(editor.token, { picture: reference });
          stage = "profile-record";
          return true;
        })
      : await changeProfilePhoto(id, expectedSubject, expectedKey, key);
    if (!updated) {
      refresh();
      return {
        status: "error",
        message: "Your profile picture changed. Review it and try again.",
      };
    }
  } catch (error) {
    const storageError =
      error instanceof ProfilePhotoStorageError ? error : undefined;
    console.warn("Profile picture update failed", {
      stage,
      code: storageError?.code ?? getCognitoErrorCode(error),
      ...(storageError?.status !== undefined && {
        status: storageError.status,
      }),
    });
    return couldNotSave;
  }

  refresh();
  return {
    status: "saved",
    message:
      intent === "save" ? "Profile picture saved." : "Profile picture removed.",
  };
}
