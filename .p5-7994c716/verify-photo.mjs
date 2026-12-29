import assert from "node:assert/strict";
import { createRequire } from "node:module";

console.log("Node:", process.version);
console.log("Platform:", process.platform);
console.log("Architecture:", process.arch);

const handlers = [
  ["dms-photo-operations", "dms-photo-operations/index.mjs"],
  ["dms-photo-resize", "index.mjs"]
];

for (const [name, entry] of handlers) {
  const path = `/packages/${name}/${entry}`;
  const mod = await import(path);

  assert.equal(typeof mod.handler, "function");
  console.log(`PASS: ${name} handler loaded`);

  const require = createRequire(path);
  const sharp = require("sharp");

  const image = await sharp({
    create: {
      width: 1024,
      height: 256,
      channels: 3,
      background: "#336699"
    }
  })
    .resize(512, 512, {
      fit: "inside",
      withoutEnlargement: true
    })
    .webp()
    .toBuffer();

  const metadata = await sharp(image).metadata();

  assert.equal(metadata.width, 512);
  assert.equal(metadata.height, 128);
  assert.equal(metadata.format, "webp");

  console.log(`PASS: ${name} native Sharp resizing`);
}

console.log("PASS: Offline Linux smoke checks");