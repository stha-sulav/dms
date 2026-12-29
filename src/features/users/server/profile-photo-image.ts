import "server-only";

import sharp from "sharp";
import { LEGACY_PROFILE_PHOTO_MAX_BYTES } from "../profile-photo";

export async function normalizeProfilePhoto(file: FormDataEntryValue | null) {
  if (
    !(file instanceof File) ||
    file.size === 0 ||
    file.size > LEGACY_PROFILE_PHOTO_MAX_BYTES
  )
    return undefined;

  const bytes = Buffer.from(await file.arrayBuffer());
  const jpeg = bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
  const png = bytes
    .subarray(0, 8)
    .equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
  const webp =
    bytes.toString("ascii", 0, 4) === "RIFF" &&
    bytes.toString("ascii", 8, 12) === "WEBP";
  if (!jpeg && !png && !webp) return undefined;

  try {
    const image = sharp(bytes, {
      failOn: "warning",
      pages: 1,
    });
    const { format } = await image.metadata();
    if (format !== (jpeg ? "jpeg" : png ? "png" : "webp")) return undefined;
    return new Uint8Array(
      await image
        .autoOrient()
        .resize({
          width: 512,
          height: 512,
          fit: "inside",
          withoutEnlargement: true,
        })
        .webp()
        .toBuffer(),
    );
  } catch {
    return undefined;
  }
}
