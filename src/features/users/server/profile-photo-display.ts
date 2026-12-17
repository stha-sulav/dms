import { reportServerError } from "@/server/report-server-error";
import "server-only";

import { cache } from "react";
import { signProfilePhotoRead } from "@/server/aws/profile-photo-storage";
import { pictureKey } from "../profile-picture-reference";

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
