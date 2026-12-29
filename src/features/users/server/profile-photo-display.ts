import { reportServerError } from "@/server/report-server-error";
import "server-only";

import { cache } from "react";
import { signProfilePhotoRead } from "@/server/aws/profile-photo-storage";
import { asyncPhotoStateEnabled } from "@/server/aws/task2-api";
import { pictureKey } from "../profile-picture-reference";
import { asyncPhotoDisplay } from "./async-photo-workflow";

export function ownedCognitoPhotoKey(
  id: string,
  reference: string | undefined,
) {
  return pictureKey(process.env.AWS_STORAGE_BUCKET, id, reference);
}

export const profilePhotoUrl = cache(async (id: string, key: string | null) => {
  if (!key?.startsWith(`profile-photos/${id}/`)) return undefined;
  return signProfilePhotoRead(key).catch((error) => {
    reportServerError("Could not load profile picture", error);
    return undefined;
  });
});

export async function accountPhotoDisplay(
  id: string,
  legacyKey: string | null,
) {
  if (asyncPhotoStateEnabled()) {
    try {
      const photo = await asyncPhotoDisplay(id);
      if (photo.override) return photo;
    } catch (error) {
      reportServerError("Could not load active profile picture", error);
      return { override: true, hasPhoto: false, url: undefined } as const;
    }
  }
  return {
    override: false,
    hasPhoto: Boolean(legacyKey),
    url: await profilePhotoUrl(id, legacyKey),
  } as const;
}

/** Photo URL for another account in an admin list; never throws. */
export async function directoryPhotoUrl(
  id: string,
  picture: string | null | undefined,
  legacyKey: string | null,
) {
  try {
    const key = picture ? ownedCognitoPhotoKey(id, picture) : legacyKey;
    return (await accountPhotoDisplay(id, key)).url;
  } catch (error) {
    reportServerError("Could not load directory profile picture", error);
    return undefined;
  }
}
