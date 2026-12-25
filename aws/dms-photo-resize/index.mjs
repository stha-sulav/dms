import {
  GetObjectCommand,
  PutObjectCommand,
  S3Client,
} from "@aws-sdk/client-s3";
import sharp from "sharp";

const s3 = new S3Client({});
const bucket = "dms-app-storage";
const originals = "task2/originals/";
const resized = "task2/resized/";
const demoMaxBytes = 10 * 1024 * 1024;
const profileMaxBytes = 768 * 1024;
const maxPixels = 20_000_000;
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
    const maxBytes = profile ? profileMaxBytes : demoMaxBytes;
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
    if (source.ContentLength > maxBytes)
      throw new Error("Image exceeds the upload size limit");
    const sourceETag = withoutETagQuotes(source.ETag);
    if (profile && (!sourceETag || (eventETag && sourceETag !== eventETag)))
      throw new Error("Original image does not match the upload event");
    const input = await source.Body.transformToByteArray();
    if (input.length === 0 || input.length > maxBytes)
      throw new Error("Image exceeds the upload size limit or is empty");

    const image = sharp(input, {
      limitInputPixels: maxPixels,
      failOn: "warning",
    });
    const { format, width, height } = await image.metadata();
    if (format !== (extension === "jpg" ? "jpeg" : extension))
      throw new Error("Image content does not match its type");
    if (!width || !height || width * height > maxPixels)
      throw new Error("Image exceeds the pixel limit");
    const output = await image
      .rotate()
      .resize({
        width: 256,
        height: 256,
        fit: "inside",
        withoutEnlargement: true,
      })
      .webp({ quality: 80 })
      .toBuffer();

    const outputKey = `${resized}${name}.webp`;
    try {
      await s3.send(
        new PutObjectCommand({
          Bucket: bucket,
          Key: outputKey,
          Body: output,
          ContentType: "image/webp",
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
