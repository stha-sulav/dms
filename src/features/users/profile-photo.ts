export const PROFILE_PHOTO_MAX_BYTES = 5 * 1024 * 1024;
export const LEGACY_PROFILE_PHOTO_MAX_BYTES = 768 * 1024;
export const PROFILE_PHOTO_ACCEPT = "image/jpeg,image/png,image/webp";

export type PendingProfilePhoto = { id: string; expiresAt: string };
