import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { resolve } from "node:path";
import { test } from "node:test";
import { pathToFileURL } from "node:url";
import { photoUploadSigningOptions } from "./dms-photo-operations/index.mjs";
import {
  maxPhotoBytes,
  photoUploadHeaders,
  signsPhotoUploadHeaders,
} from "./task2-shared/photo-image.mjs";

const packageRoot = process.env.DMS_PHOTO_OPERATIONS_PACKAGE;

test(
  "the packaged AWS SDK signs every required browser upload header",
  { skip: !packageRoot },
  async () => {
    const require = createRequire(
      pathToFileURL(resolve(packageRoot, "package.json")),
    );
    const { S3Client, PutObjectCommand } = require("@aws-sdk/client-s3");
    const { getSignedUrl } = require("@aws-sdk/s3-request-presigner");
    const client = new S3Client({
      region: "us-east-1",
      credentials: {
        accessKeyId: "SYNTHETICKEYID",
        secretAccessKey: "synthetic-signing-secret",
        sessionToken: "synthetic-session-token",
      },
      requestHandler: {
        handle() {
          throw new Error("Unexpected network request");
        },
      },
    });
    const digest = "ab".repeat(32);
    const headers = photoUploadHeaders("jpg", digest, maxPhotoBytes);
    const date = new Date("2026-01-01T00:00:00.000Z");
    const options = photoUploadSigningOptions(headers, date);
    const input = {
      Bucket: "dms-app-storage",
      Key: "task2/originals/550e8400-e29b-41d4-a716-446655440001/550e8400-e29b-41d4-a716-446655440003.jpg",
      ContentLength: maxPhotoBytes,
      ContentType: headers["content-type"],
      CacheControl: headers["cache-control"],
      IfNoneMatch: headers["if-none-match"],
      ChecksumSHA256: headers["x-amz-checksum-sha256"],
      Metadata: { sha256: digest, "upload-size": String(maxPhotoBytes) },
    };
    const sign = async (changes = {}) =>
      new URL(
        await getSignedUrl(
          client,
          new PutObjectCommand({ ...input, ...changes }),
          options,
        ),
      );
    const url = await sign();
    assert.equal(
      url.origin,
      "https://dms-app-storage.s3.us-east-1.amazonaws.com",
    );
    assert.equal(url.pathname, `/${input.Key}`);
    assert.equal(url.searchParams.get("X-Amz-Expires"), "120");
    assert.ok(
      signsPhotoUploadHeaders(url, headers),
      "Expected exactly the required signed headers",
    );
    for (const name of Object.keys(headers))
      assert.equal(url.searchParams.has(name), false);
    const signature = url.searchParams.get("X-Amz-Signature");
    for (const change of [
      { Key: `${input.Key}.other` },
      { ContentLength: maxPhotoBytes + 1 },
      { ContentType: "image/png" },
      { CacheControl: "public" },
      { IfNoneMatch: undefined },
      { ChecksumSHA256: Buffer.alloc(32).toString("base64") },
      { Metadata: { ...input.Metadata, "upload-size": "100" } },
    ]) {
      const changed = await sign(change);
      assert.ok(changed.searchParams.get("X-Amz-Signature") !== signature);
    }
  },
);
