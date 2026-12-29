import assert from "node:assert/strict";
import { test } from "node:test";
import sharp from "sharp";
import { LEGACY_PROFILE_PHOTO_MAX_BYTES } from "../profile-photo";
import { normalizeProfilePhoto } from "./profile-photo-image";

test("accepted image formats are decoded and normalized to a small metadata-free WebP", async () => {
  for (const format of ["jpeg", "png", "webp"] as const) {
    const image = await sharp({
      create: { width: 640, height: 320, channels: 3, background: "white" },
    })
      .withMetadata()
      .toFormat(format)
      .toBuffer();
    const output = await normalizeProfilePhoto(
      new File([new Uint8Array(image)], "untrusted.extension"),
    );
    assert.ok(output);
    const metadata = await sharp(output).metadata();
    assert.equal(metadata.format, "webp");
    assert.equal(metadata.width, 512);
    assert.equal(metadata.height, 256);
    assert.equal(metadata.exif, undefined);
    assert.equal(metadata.icc, undefined);
  }
});

test("an image above 16 megapixels is accepted when its file fits the upload limit", async () => {
  const image = await sharp({
    create: { width: 4096, height: 4096, channels: 3, background: "white" },
  })
    .png()
    .toBuffer();
  assert.ok(image.length <= LEGACY_PROFILE_PHOTO_MAX_BYTES);
  const output = await normalizeProfilePhoto(
    new File([new Uint8Array(image)], "large.png"),
  );
  assert.ok(output);
  const { width, height } = await sharp(output).metadata();
  assert.deepEqual([width, height], [512, 512]);
});

test("an animated WebP is saved as a still picture using its first frame", async () => {
  const image = await sharp(
    Buffer.concat([Buffer.alloc(12, 32), Buffer.alloc(12, 208)]),
    {
      raw: { width: 2, height: 4, channels: 3, pageHeight: 2 },
    },
  )
    .webp({ lossless: true })
    .toBuffer();
  assert.equal((await sharp(image).metadata()).pages, 2);
  const output = await normalizeProfilePhoto(
    new File([new Uint8Array(image)], "animated.webp"),
  );
  assert.ok(output);
  const { height, pages } = await sharp(output).metadata();
  assert.equal(height, 2);
  assert.equal(pages ?? 1, 1);
});

test("claimed MIME types cannot bypass content validation or the upload limit", async () => {
  for (const input of [
    new File(["<svg/>"], "spoofed.png", { type: "image/png" }),
    new File([new Uint8Array([255, 216, 255, 17])], "broken.jpeg", {
      type: "image/jpeg",
    }),
    new File(
      [new Uint8Array(LEGACY_PROFILE_PHOTO_MAX_BYTES + 1)],
      "large.webp",
    ),
    new File([], "empty.jpeg"),
    "some string",
  ]) {
    assert.equal(await normalizeProfilePhoto(input), undefined);
  }
});
