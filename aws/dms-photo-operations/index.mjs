import {
  isUuid,
  maxPhotoBytes,
  routes,
  sha256,
} from "../task2-shared/assertions.mjs";
import {
  createEndpoint,
  onlyFields,
  reply,
} from "../task2-shared/endpoint.mjs";
import {
  hasExactObject,
  headObject,
} from "../task2-shared/object-existence.mjs";
import {
  inspectPhoto,
  photoKeys,
  photoTypes,
} from "../task2-shared/photo-image.mjs";

const Bucket = "dms-app-storage";
const stripTag = (tag) => tag?.replace(/^"|"$/g, "");
const entityTag = (tag) =>
  typeof tag === "string" && /^[a-f0-9]{32}(?:-[0-9]+)?$/.test(tag);
const validVersion = (version) =>
  version === undefined ||
  (typeof version === "string" && /^[\x21-\x7e]{1,1024}$/.test(version));

export function createPhotoOperationsHandler(storage, settings) {
  const withKeys = (fields, action) => async (owner, input) => {
    if (
      !onlyFields(input, ["uploadId", "format", ...fields]) ||
      !isUuid(input.uploadId) ||
      typeof input.format !== "string" ||
      !Object.hasOwn(photoTypes, input.format)
    )
      return reply(400, { error: "Invalid upload" });
    return action(photoKeys(owner, input.uploadId, input.format), input);
  };
  return createEndpoint(
    "photo-operations",
    {
      [`POST ${routes.photoStage}`]: withKeys(
        ["bytesBase64", "sha256"],
        async ({ original }, input) => {
          if (
            typeof input.sha256 !== "string" ||
            !/^[a-f0-9]{64}$/.test(input.sha256)
          )
            return reply(400, { error: "Invalid checksum" });
          const object = { Bucket, Key: original };
          if (input.bytesBase64 !== undefined) {
            if (
              typeof input.bytesBase64 !== "string" ||
              input.bytesBase64.length > Math.ceil(maxPhotoBytes / 3) * 4
            )
              return reply(413, { error: "Image too large" });
            const bytes = Buffer.from(input.bytesBase64, "base64");
            if (
              bytes.toString("base64") !== input.bytesBase64 ||
              sha256(bytes) !== input.sha256 ||
              (await inspectPhoto(bytes)) !== input.format
            )
              return reply(400, { error: "Invalid image" });
            try {
              const result = await storage.put({
                ...object,
                Body: bytes,
                ContentType: photoTypes[input.format],
                IfNoneMatch: "*",
                CacheControl: "private, no-store",
                Metadata: { sha256: input.sha256 },
                ChecksumSHA256: Buffer.from(input.sha256, "hex").toString(
                  "base64",
                ),
              });
              const sourceETag = stripTag(result.ETag);
              if (!entityTag(sourceETag) || !validVersion(result.VersionId))
                throw new Error("Original unconfirmed");
              return reply(201, {
                sourceETag,
                sourceVersion: result.VersionId,
              });
            } catch (error) {
              if (error?.$metadata?.httpStatusCode !== 412) throw error;
            }
          }
          const existing = await headObject(storage, object);
          if (!existing) return reply(404, { error: "Original unavailable" });
          const sourceETag = stripTag(existing.ETag);
          if (
            existing.Metadata?.sha256 !== input.sha256 ||
            existing.ContentType !== photoTypes[input.format] ||
            !entityTag(sourceETag) ||
            !validVersion(existing.VersionId)
          )
            return reply(409, { error: "Original mismatch" });
          return reply(200, { sourceETag, sourceVersion: existing.VersionId });
        },
      ),
      [`POST ${routes.photoCheck}`]: withKeys(
        ["sourceETag", "sourceVersion"],
        async ({ resized }, input) => {
          if (
            !entityTag(input.sourceETag) ||
            !validVersion(input.sourceVersion)
          )
            return reply(400, { error: "Invalid source" });
          const object = { Bucket, Key: resized };
          if (!(await hasExactObject(storage, object)))
            return reply(200, { state: "processing" });
          const output = await headObject(storage, object);
          if (!output) return reply(200, { state: "processing" });
          if (
            output.ContentType !== "image/webp" ||
            output.Metadata?.["source-etag"] !== input.sourceETag ||
            output.Metadata?.["source-version"] !== input.sourceVersion
          )
            return reply(409, { error: "Output mismatch" });
          return reply(200, { state: "verified" });
        },
      ),
      [`POST ${routes.photoRead}`]: withKeys([], async ({ resized }) => {
        const object = { Bucket, Key: resized };
        if (!(await headObject(storage, object)))
          return reply(404, { error: "Photo unavailable" });
        return reply(200, await storage.sign(object));
      }),
    },
    settings,
  );
}

let runtime;
export async function handler(event) {
  if (!runtime) {
    const [s3, signer] = await Promise.all([
      import("@aws-sdk/client-s3"),
      import("@aws-sdk/s3-request-presigner"),
    ]);
    const store = new s3.S3Client({});
    runtime = createPhotoOperationsHandler({
      put: (input) => store.send(new s3.PutObjectCommand(input)),
      list: (input) => store.send(new s3.ListObjectsV2Command(input)),
      head: (input) => store.send(new s3.HeadObjectCommand(input)),
      async sign(input) {
        const expiresAt = new Date(Date.now() + 60_000).toISOString();
        const url = await signer.getSignedUrl(
          store,
          new s3.GetObjectCommand({
            ...input,
            ResponseCacheControl: "private, no-store",
            ResponseContentType: "image/webp",
          }),
          { expiresIn: 60 },
        );
        return { url, expiresAt };
      },
    });
  }
  return runtime(event);
}
