import "server-only";

import { z } from "zod";
import {
  callTask2,
  checkedObjectUrl,
  Task2ApiError,
} from "@/server/aws/task2-api";
import { sha256 } from "../../../../aws/task2-shared/assertions.mjs";
import {
  inspectPhoto,
  photoKeys,
  photoUploadHeaders,
  signsPhotoUploadHeaders,
  uploadExpiresSeconds,
} from "../../../../aws/task2-shared/photo-image.mjs";
import {
  LEGACY_PROFILE_PHOTO_MAX_BYTES,
  PROFILE_PHOTO_MAX_BYTES,
} from "../profile-photo";
import {
  finishUnsuccessfulPhoto,
  promotePhoto,
  readActivePhoto,
  readPhotoState,
  recordPhotoSource,
  removeAsyncPhoto,
  reservePhoto,
} from "./async-photo-repository";

const source = z.object({
  sourceETag: z.string().regex(/^[a-f0-9]{32}(?:-[0-9]+)?$/),
  sourceVersion: z.string().optional(),
});
const check = z.object({ state: z.enum(["processing", "verified", "failed"]) });
const location = z.object({ url: z.url(), expiresAt: z.iso.datetime() });
const formats = z.enum(["jpg", "png", "webp"]);
const uploadRequest = z.strictObject({
  contentType: z.enum(["image/jpeg", "image/png", "image/webp"]),
  contentLength: z.number().int().min(1).max(PROFILE_PHOTO_MAX_BYTES),
  sha256: z.string().regex(/^[a-f0-9]{64}$/),
});
const processing = {
  status: "processing",
  message: "Your picture is processing.",
} as const;
const failed = {
  status: "error",
  message:
    "Could not update your picture. Your previous picture is still available.",
} as const;
const saved = { status: "saved", message: "Profile picture saved." } as const;
type Upload = NonNullable<Awaited<ReturnType<typeof reservePhoto>>>;

async function stage(upload: Upload, bytesBase64?: string) {
  return source.parse(
    await callTask2("photoStage", upload.userId, {
      uploadId: upload.id,
      format: upload.format,
      sha256: upload.sha256,
      bytesBase64,
    }),
  );
}

export async function authorizeAsyncPhoto(
  userId: string,
  subject: string,
  request: unknown,
) {
  const parsed = uploadRequest.safeParse(request);
  if (!parsed.success)
    return {
      status: "error",
      message: "Choose a JPEG, PNG, or WebP image up to 5 MiB.",
    } as const;
  const { contentType, contentLength, sha256 } = parsed.data;
  const format =
    contentType === "image/jpeg"
      ? "jpg"
      : contentType === "image/png"
        ? "png"
        : "webp";
  const upload = await reservePhoto(userId, subject, format, sha256);
  if (!upload) return failed;
  try {
    const permission = location.parse(
      await callTask2("photoStage", userId, {
        uploadId: upload.id,
        format,
        sha256,
        contentLength,
      }),
    );
    const headers = photoUploadHeaders(format, sha256, contentLength);
    const url = new URL(
      checkedObjectUrl(
        permission.url,
        photoKeys(userId, upload.id, format).original,
        uploadExpiresSeconds,
      ),
    );
    if (
      !signsPhotoUploadHeaders(url, headers) ||
      Date.parse(permission.expiresAt) <= Date.now() ||
      Date.parse(permission.expiresAt) > upload.expiresAt.getTime()
    )
      throw new Task2ApiError(503);
    return {
      status: "authorized",
      url: url.href,
      headers,
      pendingPhoto: {
        id: upload.id,
        expiresAt: upload.expiresAt.toISOString(),
      },
    } as const;
  } catch {
    await finishUnsuccessfulPhoto(upload, "FAILED");
    return failed;
  }
}

export async function startAsyncPhoto(
  userId: string,
  subject: string,
  file: FormDataEntryValue | null,
) {
  if (
    !(file instanceof File) ||
    file.size === 0 ||
    file.size > LEGACY_PROFILE_PHOTO_MAX_BYTES
  )
    return {
      status: "error",
      message: "Choose a JPEG, PNG, or WebP image up to 768 KiB.",
    } as const;
  const bytes = Buffer.from(await file.arrayBuffer());
  const format = formats.safeParse(await inspectPhoto(bytes));
  if (!format.success)
    return {
      status: "error",
      message:
        "Choose a valid JPEG, PNG, or WebP image of up to 20 megapixels.",
    } as const;
  const upload = await reservePhoto(
    userId,
    subject,
    format.data,
    sha256(bytes),
  );
  if (!upload) return failed;
  let result: z.infer<typeof source>;
  try {
    result = await stage(upload, bytes.toString("base64"));
  } catch (error) {
    if (
      error instanceof Task2ApiError &&
      [400, 409, 413].includes(error.status)
    ) {
      await finishUnsuccessfulPhoto(upload, "FAILED");
      return failed;
    }
    return processing;
  }
  await recordPhotoSource(upload, result);
  return processing;
}

export async function checkAsyncPhoto(
  userId: string,
  subject: string,
  uploadId?: string,
) {
  const row = await readPhotoState(userId);
  let upload = row?.latest;
  if (uploadId !== undefined && upload?.id !== uploadId)
    return {
      status: "error",
      message:
        "This upload is no longer current. Reload Account to see your latest picture.",
    } as const;
  if (upload?.status === "PROMOTED") return saved;
  if (
    !upload ||
    (upload.status !== "STAGING" && upload.status !== "PROCESSING")
  )
    return failed;
  if (upload.expiresAt.getTime() <= Date.now()) {
    await finishUnsuccessfulPhoto(upload, "EXPIRED");
    return failed;
  }
  try {
    if (upload.status === "STAGING") {
      const recovered = await stage(upload);
      upload = await recordPhotoSource(upload, recovered);
      if (!upload) return processing;
    }
    const result = check.parse(
      await callTask2("photoCheck", userId, {
        uploadId: upload.id,
        format: upload.format,
        sourceETag: upload.sourceETag,
        sourceVersion: upload.sourceVersion ?? undefined,
      }),
    );
    if (result.state === "processing") return processing;
    if (result.state === "failed") {
      await finishUnsuccessfulPhoto(upload, "FAILED");
      return {
        status: "error",
        message:
          "Choose a valid JPEG, PNG, or WebP image up to 20 megapixels and 8,192 pixels per side.",
      } as const;
    }
    return (await promotePhoto(upload, subject)) ? saved : processing;
  } catch (error) {
    if (error instanceof Task2ApiError && error.status === 409) {
      await finishUnsuccessfulPhoto(upload, "FAILED");
      return failed;
    }
    return processing;
  }
}

export async function clearAsyncPhoto(userId: string, subject: string) {
  return (await removeAsyncPhoto(userId, subject))
    ? ({ status: "saved", message: "Profile picture removed." } as const)
    : failed;
}

export async function asyncPhotoDisplay(userId: string) {
  const active = await readActivePhoto(userId);
  if (!active || active.mode === "LEGACY") return { override: false } as const;
  if (active.mode === "CLEARED" || !active.id || !active.format)
    return { override: true, hasPhoto: false, url: undefined } as const;
  try {
    const { url } = location.parse(
      await callTask2("photoRead", userId, {
        uploadId: active.id,
        format: active.format,
      }),
    );
    return {
      override: true,
      hasPhoto: true,
      url: checkedObjectUrl(
        url,
        photoKeys(userId, active.id, active.format).resized,
      ),
    } as const;
  } catch {
    return { override: true, hasPhoto: true, url: undefined } as const;
  }
}
