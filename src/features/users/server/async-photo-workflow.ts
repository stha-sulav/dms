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
} from "../../../../aws/task2-shared/photo-image.mjs";
import { PROFILE_PHOTO_MAX_BYTES } from "../profile-photo";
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
const check = z.object({ state: z.enum(["processing", "verified"]) });
const location = z.object({ url: z.url(), expiresAt: z.iso.datetime() });
const formats = z.enum(["jpg", "png", "webp"]);
const processing = {
  status: "processing",
  message: "Your picture is processing. Check again shortly.",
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

export async function startAsyncPhoto(
  userId: string,
  subject: string,
  file: FormDataEntryValue | null,
) {
  if (
    !(file instanceof File) ||
    file.size === 0 ||
    file.size > PROFILE_PHOTO_MAX_BYTES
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

export async function checkAsyncPhoto(userId: string, subject: string) {
  const row = await readPhotoState(userId);
  let upload = row?.latest;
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
