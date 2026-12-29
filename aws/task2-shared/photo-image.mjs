import sharp from "sharp";

export const maxPhotoBytes = 5 * 1024 * 1024;
export const legacyMaxPhotoBytes = 768 * 1024;
export const maxPhotoPixels = 20_000_000;
export const maxPhotoDimension = 8192;
export const uploadExpiresSeconds = 120;
export const photoFailureType = "application/json";
export const photoTypes = {
  jpg: "image/jpeg",
  png: "image/png",
  webp: "image/webp",
};

export function validPhotoSize(size) {
  return Number.isSafeInteger(size) && size > 0 && size <= maxPhotoBytes;
}

export async function openPhoto(bytes) {
  if (!validPhotoSize(bytes.length)) throw new Error("Image size limit");
  const format =
    bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff
      ? "jpg"
      : bytes
            .subarray(0, 8)
            .equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))
        ? "png"
        : bytes.toString("ascii", 0, 4) === "RIFF" &&
            bytes.toString("ascii", 8, 12) === "WEBP"
          ? "webp"
          : null;
  if (!format) throw new Error("Unsupported image format");
  const image = sharp(bytes, {
    limitInputPixels: maxPhotoPixels,
    failOn: "warning",
    pages: 1,
  });
  const dimensions = await image.metadata();
  if (dimensions.format !== (format === "jpg" ? "jpeg" : format))
    throw new Error("Image content does not match its type");
  const { width, height } = dimensions;
  if (
    !width ||
    !height ||
    width * height > maxPhotoPixels ||
    width > maxPhotoDimension ||
    height > maxPhotoDimension
  )
    throw new Error("Image exceeds the dimension limit");
  return { image, format };
}

export function photoUploadHeaders(format, sha256, size) {
  return {
    "content-type": photoTypes[format],
    "if-none-match": "*",
    "cache-control": "private, no-store",
    "x-amz-checksum-sha256": Buffer.from(sha256, "hex").toString("base64"),
    "x-amz-meta-sha256": sha256,
    "x-amz-meta-upload-size": String(size),
  };
}

export function signsPhotoUploadHeaders(url, headers) {
  const values = url.searchParams.getAll("X-Amz-SignedHeaders");
  return (
    values.length === 1 &&
    values[0] ===
      ["host", "content-length", ...Object.keys(headers)].sort().join(";")
  );
}
export function photoKeys(owner, uploadId, format) {
  const suffix = `${owner}/${uploadId}.${format}`;
  return {
    original: `task2/originals/${suffix}`,
    resized: `task2/resized/${suffix}.webp`,
  };
}

export async function inspectPhoto(bytes) {
  try {
    const { image, format } = await openPhoto(bytes);
    await image.stats();
    return format;
  } catch {
    return null;
  }
}
