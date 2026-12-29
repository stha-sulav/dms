import { createHash } from "node:crypto";
import {
  GetObjectCommand,
  PutObjectCommand,
  S3Client,
} from "@aws-sdk/client-s3";
import sharp from "sharp";
import {
  maxPhotoBytes,
  maxPhotoPixels,
  openPhoto,
  photoFailureType,
  photoTypes,
} from "../task2-shared/photo-image.mjs";

const s3 = new S3Client({});
const bucket = "dms-app-storage";
const originals = "task2/originals/";
const resized = "task2/resized/";
const demoMaxBytes = 10 * 1024 * 1024;
const uuid =
  "[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}";
const profileKey = new RegExp(`^${uuid}/${uuid}\\.(jpg|jpeg|png|webp)$`);
const demoKey = /^[a-z0-9][a-z0-9 ._-]*\.(jpe?g|png|webp)$/i;

function withoutETagQuotes(value) {
  return value?.replace(/^"|"$/g, "");
}

export async function handler(event, context) {
  for (const record of event?.Records ?? []) {
    if (
      record.s3?.bucket?.name !== bucket ||
      !record.eventName?.startsWith("ObjectCreated:")
    )
      continue;
    const object = record.s3.object;
    if (typeof object?.key !== "string") continue;
    const key = decodeURIComponent(object.key.replace(/\+/g, " "));
    if (!key.startsWith(originals)) continue;
    const name = key.slice(originals.length);
    const profile = profileKey.exec(name);
    const extension = profile?.[1] ?? demoKey.exec(name)?.[1].toLowerCase();
    if (!extension) continue;
    const maxBytes = profile ? maxPhotoBytes : demoMaxBytes;
    if (object.size > maxBytes)
      throw new Error("Image exceeds the upload size limit");

    const eventETag = withoutETagQuotes(object.eTag);
    const source = await s3.send(
      new GetObjectCommand({
        Bucket: bucket,
        Key: key,
        VersionId: object.versionId,
        ...(profile && eventETag && { IfMatch: `"${eventETag}"` }),
      }),
    );
    if (
      !Number.isSafeInteger(source.ContentLength) ||
      source.ContentLength < 1 ||
      source.ContentLength > maxBytes
    ) {
      source.Body?.destroy?.();
      throw new Error("Image exceeds the upload size limit");
    }
    const sourceETag = withoutETagQuotes(source.ETag);
    if (profile && (!sourceETag || (eventETag && sourceETag !== eventETag))) {
      source.Body?.destroy?.();
      throw new Error("Original image does not match the upload event");
    }
    const bytes = await source.Body.transformToByteArray();
    if (bytes.length !== source.ContentLength)
      throw new Error("Image does not match its declared size");
    const input = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);

    const direct = profile && source.Metadata?.["upload-size"] !== undefined;
    const format = extension === "jpeg" ? "jpg" : extension;
    let output;
    let contentType = "image/webp";
    try {
      if (
        direct &&
        (source.ContentType !== photoTypes[format] ||
          source.Metadata["upload-size"] !== String(input.length) ||
          source.Metadata.sha256 !==
            createHash("sha256").update(input).digest("hex"))
      )
        throw new Error("Image does not match authorized upload");
      const photo = profile ? await openPhoto(input) : undefined;
      const image =
        photo?.image ??
        sharp(input, {
          limitInputPixels: maxPhotoPixels,
          failOn: "warning",
        });
      if (
        (photo?.format ?? (await image.metadata()).format) !==
        (photo || format !== "jpg" ? format : "jpeg")
      )
        throw new Error("Image content does not match its type");
      const outputSize = profile ? 512 : 256;
      output = await image
        .autoOrient()
        .resize({
          width: outputSize,
          height: outputSize,
          fit: "inside",
          withoutEnlargement: true,
        })
        .webp({ quality: 80 })
        .toBuffer();
    } catch (error) {
      if (!direct) throw error;
      // A terminal decode failure is source-bound like a successful result.
      contentType = photoFailureType;
      output = Buffer.from("{}");
    }

    const outputKey = `${resized}${name}.webp`;
    try {
      await s3.send(
        new PutObjectCommand({
          Bucket: bucket,
          Key: outputKey,
          Body: output,
          ContentType: contentType,
          CacheControl: "private, no-store",
          ...(profile && {
            IfNoneMatch: "*",
            Metadata: {
              "source-etag": sourceETag,
              ...(object.versionId && { "source-version": object.versionId }),
            },
          }),
        }),
      );
    } catch (error) {
      // A UUID-scoped original is write-once. Its resized object has one destination.
      if (profile && error?.$metadata?.httpStatusCode === 412) continue;
      throw error;
    }
    console.info(
      JSON.stringify({
        requestId: context.awsRequestId,
        inputBytes: input.length,
        outputBytes: output.length,
      }),
    );
  }
}
