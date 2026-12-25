import sharp from "sharp";
import { maxPhotoBytes } from "./assertions.mjs";

export const photoTypes = {
  jpg: "image/jpeg",
  png: "image/png",
  webp: "image/webp",
};
export function photoKeys(owner, uploadId, format) {
  const suffix = `${owner}/${uploadId}.${format}`;
  return {
    original: `task2/originals/${suffix}`,
    resized: `task2/resized/${suffix}.webp`,
  };
}

export async function inspectPhoto(bytes) {
  if (bytes.length === 0 || bytes.length > maxPhotoBytes) return null;
  try {
    const image = sharp(bytes, {
      limitInputPixels: 20_000_000,
      failOn: "warning",
      pages: 1,
    });
    const { format, width, height } = await image.metadata();
    const extension = format === "jpeg" ? "jpg" : format;
    if (
      !Object.hasOwn(photoTypes, extension) ||
      !width ||
      !height ||
      width * height > 20_000_000
    )
      return null;
    await image.stats();
    return extension;
  } catch {
    return null;
  }
}
