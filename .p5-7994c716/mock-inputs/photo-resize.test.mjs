import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { beforeEach, test } from "node:test";
import sharp from "sharp";
import {
  GetObjectCommand,
  PutObjectCommand,
  services,
} from "./fixtures/report-lambda-mocks.mjs";

const { handler } = await import("./dms-photo-resize/index.mjs");
const owner = "550e8400-e29b-41d4-a716-446655440000";
const upload = "660e8400-e29b-41d4-a716-446655440001";
const secondUpload = "660e8400-e29b-41d4-a716-446655440002";
const original = `task2/originals/${owner}/${upload}.jpg`;
const resized = `task2/resized/${owner}/${upload}.jpg.webp`;
const bucket = "dms-app-storage";
const context = { awsRequestId: "synthetic-request" };
const etag = "0123456789abcdef0123456789abcdef";
const smallJpeg = await sharp({
  create: { width: 640, height: 320, channels: 3, background: "white" },
})
  .jpeg()
  .toBuffer();
let reads;
let writes;
let objects;
let inputs;

function creation(key = original, fields = {}) {
  return {
    Records: [
      {
        eventName: "ObjectCreated:Put",
        s3: {
          bucket: { name: bucket },
          object: {
            key: encodeURIComponent(key),
            size: smallJpeg.length,
            eTag: etag,
            ...fields,
          },
        },
      },
    ],
  };
}

function source(bytes = smallJpeg, extra = {}) {
  return {
    ContentLength: bytes.length,
    ETag: `"${etag}"`,
    Body: { transformToByteArray: async () => bytes },
    ...extra,
  };
}

function responseError(status) {
  return Object.assign(new Error("Synthetic S3 error"), {
    $metadata: { httpStatusCode: status },
  });
}

beforeEach((t) => {
  reads = [];
  writes = [];
  objects = new Map();
  inputs = new Map([[original, source()]]);
  t.mock.method(console, "info", () => {});
  services.s3 = async (command) => {
    const request = command.input;
    assert.equal(request.Bucket, bucket);
    if (command instanceof GetObjectCommand) {
      reads.push(request);
      const object = inputs.get(request.Key);
      if (!object) throw responseError(404);
      if (request.IfMatch && request.IfMatch !== object.ETag)
        throw responseError(412);
      return object;
    }
    assert.ok(command instanceof PutObjectCommand);
    writes.push(request);
    if (request.IfNoneMatch === "*" && objects.has(request.Key))
      throw responseError(412);
    objects.set(request.Key, request);
    return {};
  };
});

test("resizes an owner-scoped original to a private, write-once WebP bound to its source", async () => {
  await handler(
    creation(original, { versionId: "synthetic-version" }),
    context,
  );
  assert.deepEqual(reads, [
    {
      Bucket: bucket,
      Key: original,
      VersionId: "synthetic-version",
      IfMatch: `"${etag}"`,
    },
  ]);
  assert.equal(objects.size, 1);
  const result = objects.get(resized);
  assert.equal(result.IfNoneMatch, "*");
  assert.equal(result.ContentType, "image/webp");
  assert.equal(result.CacheControl, "private, no-store");
  assert.equal(result.ACL, undefined);
  assert.deepEqual(result.Metadata, {
    "source-etag": etag,
    "source-version": "synthetic-version",
  });
  const { format, width, height } = await sharp(result.Body).metadata();
  assert.deepEqual(
    { format, width, height },
    { format: "webp", width: 512, height: 256 },
  );
});

test("keeps the existing flat demo output key using local fixtures", async () => {
  const demo = "task2/originals/h1.jpg";
  inputs.set(demo, source());
  await handler(creation(demo), context);
  assert.ok(objects.has("task2/resized/h1.jpg.webp"));
  assert.equal(writes[0].IfNoneMatch, undefined);
});

test("ignores output events, unrelated keys, invalid owner paths and the wrong bucket", async () => {
  for (const key of [
    resized,
    "profile-photos/legacy.webp",
    "task2/originals/not-a-uuid/file.jpg",
    `task2/originals/${owner}/../${upload}.jpg`,
  ]) {
    await handler(creation(key), context);
  }
  const wrongBucket = creation();
  wrongBucket.Records[0].s3.bucket.name = "synthetic-wrong-bucket";
  await handler(wrongBucket, context);
  const deletion = creation();
  deletion.Records[0].eventName = "ObjectRemoved:Delete";
  await handler(deletion, context);
  assert.equal(reads.length, 0);
  assert.equal(writes.length, 0);
});

test("duplicate S3 deliveries cannot overwrite the owner-scoped resized object", async () => {
  await Promise.all([
    handler(creation(), context),
    handler(creation(), context),
  ]);
  const first = objects.get(resized);
  assert.ok(first);
  assert.equal(writes.length, 2);
  await handler(creation(), context);
  assert.equal(objects.get(resized), first);
  assert.equal(objects.size, 1);
});

test("out-of-order uploads keep distinct output keys and source bindings", async () => {
  const later = `task2/originals/${owner}/${secondUpload}.jpg`;
  const laterResized = `task2/resized/${owner}/${secondUpload}.jpg.webp`;
  const laterETag = "abcdef0123456789abcdef0123456789";
  inputs.set(later, source(smallJpeg, { ETag: `"${laterETag}"` }));
  await handler(creation(later, { eTag: laterETag }), context);
  const laterResult = objects.get(laterResized);
  await handler(creation(), context);
  assert.equal(objects.get(laterResized), laterResult);
  assert.equal(objects.get(resized).Metadata["source-etag"], etag);
  assert.equal(laterResult.Metadata["source-etag"], laterETag);
});

test("refuses stale or unverified source ETags and preserves any existing output", async () => {
  await handler(creation(), context);
  const previous = objects.get(resized);
  await assert.rejects(
    handler(creation(original, { eTag: "different-etag" }), context),
    {
      $metadata: { httpStatusCode: 412 },
    },
  );
  inputs.set(original, source(smallJpeg, { ETag: undefined }));
  await assert.rejects(
    handler(creation(original, { eTag: undefined }), context),
    /does not match/,
  );
  assert.equal(objects.get(resized), previous);
  assert.equal(writes.length, 1);
});

test("checks owner-scoped file size at the event, S3 response and decoded-byte boundaries", async () => {
  const tooLarge = 5 * 1024 * 1024 + 1;
  await assert.rejects(
    handler(creation(original, { size: tooLarge }), context),
    /size limit/,
  );
  assert.equal(reads.length, 0);
  inputs.set(original, source(smallJpeg, { ContentLength: tooLarge }));
  await assert.rejects(handler(creation(), context), /size limit/);
  inputs.set(
    original,
    source(Buffer.alloc(tooLarge), { ContentLength: undefined }),
  );
  await assert.rejects(handler(creation(), context), /size limit/);
  assert.equal(writes.length, 0);
});

test("direct uploads fit portrait, landscape and square photos inside 512 without upscaling", async () => {
  for (const [extension, width, height, outputWidth, outputHeight] of [
    ["jpg", 320, 640, 256, 512],
    ["png", 640, 320, 512, 256],
    ["webp", 640, 640, 512, 512],
    ["webp", 40, 40, 40, 40],
  ]) {
    const format = extension === "jpg" ? "jpeg" : extension;
    const key = `task2/originals/${owner}/${secondUpload}.${extension}`;
    const outputKey = `task2/resized/${owner}/${secondUpload}.${extension}.webp`;
    const image = await sharp({
      create: { width, height, channels: 3, background: "white" },
    })
      .toFormat(format)
      .toBuffer();
    const bytes =
      extension === "jpg"
        ? Buffer.concat([image, Buffer.alloc(5 * 1024 * 1024 - image.length)])
        : image;
    inputs.set(key, directSource(bytes, format));
    objects.clear();
    await handler(creation(key, { size: bytes.length }), context);
    const result = objects.get(outputKey);
    assert.equal(result.ContentType, "image/webp");
    const decoded = await sharp(result.Body).metadata();
    assert.equal(decoded.width, outputWidth);
    assert.equal(decoded.height, outputHeight);
  }
});

function directSource(bytes, format) {
  return source(bytes, {
    ContentType: `image/${format}`,
    Metadata: {
      "upload-size": String(bytes.length),
      sha256: createHash("sha256").update(bytes).digest("hex"),
    },
  });
}

test("invalid direct uploads produce a source-bound failure without overwriting any output", async () => {
  const oversized = await sharp({
    create: { width: 5000, height: 4200, channels: 3, background: "white" },
  })
    .png()
    .toBuffer();
  const tooLong = await sharp({
    create: { width: 8193, height: 5, channels: 3, background: "white" },
  })
    .png()
    .toBuffer();
  const key = `task2/originals/${owner}/${upload}.png`;
  const outputKey = `task2/resized/${owner}/${upload}.png.webp`;
  for (const bytes of [Buffer.from("invalid image"), oversized, tooLong]) {
    objects.clear();
    inputs.set(key, directSource(bytes, "png"));
    await handler(creation(key, { size: bytes.length }), context);
    const failure = objects.get(outputKey);
    assert.equal(failure.ContentType, "application/json");
    assert.equal(failure.Metadata["source-etag"], etag);
    assert.equal(failure.IfNoneMatch, "*");
    await handler(creation(key, { size: bytes.length }), context);
    assert.equal(objects.get(outputKey), failure);
  }
});

test("rejects spoofed, invalid and oversized-dimension images before writing a resized object", async () => {
  const png = await sharp(smallJpeg).png().toBuffer();
  inputs.set(original, source(png));
  await assert.rejects(handler(creation(), context), /content does not match/);
  inputs.set(original, source(Buffer.from("this is not an image")));
  await assert.rejects(
    handler(creation(), context),
    /unsupported image format/i,
  );

  const wide = await sharp({
    create: { width: 5000, height: 4200, channels: 3, background: "white" },
  })
    .png()
    .toBuffer();
  const wideKey = `task2/originals/${owner}/${upload}.png`;
  inputs.set(wideKey, source(wide));
  await assert.rejects(handler(creation(wideKey), context), /pixel limit/i);
  assert.equal(writes.length, 0);
});

test("reports failed S3 reads and output writes for retry", async () => {
  inputs.delete(original);
  await assert.rejects(handler(creation(), context), {
    $metadata: { httpStatusCode: 404 },
  });
  inputs.set(original, source());
  const send = services.s3;
  services.s3 = async (command) => {
    if (command instanceof PutObjectCommand) throw responseError(503);
    return send(command);
  };
  await assert.rejects(handler(creation(), context), {
    $metadata: { httpStatusCode: 503 },
  });
  assert.equal(objects.size, 0);
  services.s3 = send;
  await handler(creation(), context);
  assert.ok(objects.has(resized));
});
