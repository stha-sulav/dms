import assert from "node:assert/strict";
import { generateKeyPairSync } from "node:crypto";
import { beforeEach, test } from "node:test";
import sharp from "sharp";
import { asyncPhotoWritesEnabled } from "@/server/aws/task2-api";
import {
  photoKeys,
  photoUploadHeaders,
} from "../../../../aws/task2-shared/photo-image.mjs";
import {
  promotePhoto,
  readActivePhoto,
  readPhotoState,
  recordPhotoSource,
  removeAsyncPhoto,
  reservePhoto,
} from "./async-photo-repository";
import {
  asyncPhotoDisplay,
  authorizeAsyncPhoto,
  checkAsyncPhoto,
  startAsyncPhoto,
} from "./async-photo-workflow";
import { accountPhotoDisplay } from "./profile-photo-display";

const user = "550e8400-e29b-41d4-a716-446655440000";
const subject = "550e8400-e29b-41d4-a716-446655440001";
const other = "550e8400-e29b-41d4-a716-446655440002";
const otherSubject = "550e8400-e29b-41d4-a716-446655440003";
const owners = new Map([
  [user, subject],
  [other, otherSubject],
]);
const sourceETag = "b".repeat(32);
const sourceVersion = "fixture-version";
const when = new Date().toISOString();
type Values = unknown[];
const heads = new Map<string, Values>();
const uploads = new Map<string, Values>();
let queryUsers: typeof import("@/features/auth/server/session-test-setup.mjs").queryUsers;
const imageBytes = sharp({
  create: { width: 16, height: 16, channels: 3, background: "white" },
})
  .jpeg()
  .toBuffer();

const legacyKey = `profile-photos/${user}/550e8400-e29b-41d4-a716-446655440004.webp`;
const normalize = (value: unknown) =>
  value instanceof Date ? value.toISOString() : value;

beforeEach(async () => {
  ({ queryUsers } = await import(
    "@/features/auth/server/session-test-setup.mjs"
  ));
  heads.clear();
  uploads.clear();
  queryUsers.mock.restore();
  queryUsers.mock.mockImplementation(async ({ text }, params = []) => {
    if (/^(begin|commit|rollback)\b/.test(text)) return { rows: [] };
    if (text.includes('from "users"') && text.endsWith("for update")) {
      assert.match(
        text,
        /"users"\."id" = \$1 and "users"\."cognito_sub" = \$2/,
      );
      return {
        rows: owners.get(String(params[0])) === params[1] ? [[params[0]]] : [],
      };
    }
    if (text.startsWith('insert into "profile_photo_state"')) {
      assert.match(
        text,
        /"generation" = "profile_photo_state"\."generation" \+ 1/,
      );
      const [id, , mode] = params.map(String);
      const former = heads.get(id);
      const row = [
        id,
        String(BigInt(String(former?.[1] ?? "0")) + BigInt(1)),
        mode === "CLEARED" ? mode : (former?.[2] ?? mode),
        mode === "CLEARED" ? null : (former?.[3] ?? null),
      ];
      heads.set(id, row);
      return { rows: [row] };
    }
    if (text.startsWith('insert into "profile_photo_uploads"')) {
      const [id, owner, generation, format, digest, status] = params;
      const row = [
        id,
        owner,
        generation,
        format,
        digest,
        null,
        null,
        status,
        new Date(Date.now() + 900_000).toISOString(),
        when,
        when,
      ];
      uploads.set(String(id), row);
      return { rows: [row] };
    }
    if (
      text.startsWith("select") &&
      text.includes('from "profile_photo_state"')
    ) {
      const head = heads.get(String(params.at(-1)));
      if (!head) return { rows: [] };
      if (text.endsWith("for update")) return { rows: [head] };
      if (text.startsWith('select "profile_photo_state"."mode"')) {
        const row = uploads.get(String(head[3]));
        return { rows: [[head[2], row?.[0] ?? null, row?.[3] ?? null]] };
      }
      const row = [...uploads.values()].find(
        (upload) =>
          upload[1] === head[0] && String(upload[2]) === String(head[1]),
      );
      return { rows: [[...head, ...(row ?? Array(11).fill(null))]] };
    }
    if (text.startsWith('update "profile_photo_state"')) {
      const row = heads.get(String(params.at(-1)));
      assert.ok(row);
      const active = /"active_upload_id" = \$(\d+)/.exec(text);
      assert.ok(active);
      const uploadId = params[Number(active[1]) - 1];
      assert.equal(uploads.get(String(uploadId))?.[1], row[0]);
      row[2] = "RESIZED";
      row[3] = uploadId;
      return { rows: [] };
    }
    if (text.startsWith('update "profile_photo_uploads"')) {
      const [assignments, predicate] = text.split(" where ");
      const parameter = (expr: string, column: string) => {
        const index = new RegExp(`"${column}" = \\$(\\d+)`).exec(expr)?.[1];
        return index ? params[Number(index) - 1] : undefined;
      };
      const status = parameter(assignments, "status");
      const owner = parameter(predicate, "user_id");
      const id = parameter(predicate, "id");
      const expectedStatus = parameter(predicate, "status");
      const updated = [...uploads.values()]
        .filter(
          (row) =>
            row[1] === owner &&
            (id === undefined
              ? ["STAGING", "PROCESSING"].includes(String(row[7]))
              : row[0] === id && row[7] === expectedStatus),
        )
        .filter(
          (row) =>
            (!predicate.includes('"expires_at" > now()') ||
              Date.parse(String(row[8])) > Date.now()) &&
            (!predicate.includes('"expires_at" <= now()') ||
              Date.parse(String(row[8])) <= Date.now()),
        );
      if (status === "PROCESSING" || status === "PROMOTED")
        assert.match(predicate, /"expires_at" > now\(\)/);
      if (status === "PROMOTED") {
        assert.match(predicate, /"source_etag" = \$\d+.*"source_version"/);
        assert.ok(
          updated.every(
            (row) =>
              row[5] === parameter(predicate, "source_etag") &&
              row[6] === (parameter(predicate, "source_version") ?? null),
          ),
        );
      }
      for (const row of updated) {
        row[7] = status;
        if (status === "PROCESSING") {
          row[5] = parameter(assignments, "source_etag");
          row[6] = parameter(assignments, "source_version") ?? null;
        }
      }
      return {
        rows: updated.map((row) =>
          status === "PROMOTED" ? [row[0]] : row.map(normalize),
        ),
      };
    }
    throw new Error(`Unexpected mock SQL: ${text}`);
  });
});

test("durable photo generations reject another account, older completion, expiry and removal races", async () => {
  assert.equal(
    await reservePhoto(user, otherSubject, "jpg", "0".repeat(64)),
    undefined,
  );
  const older = await reservePhoto(user, subject, "jpg", "1".repeat(64));
  assert.ok(older);
  const processing = await recordPhotoSource(older, {
    sourceETag,
    sourceVersion,
  });
  assert.ok(processing);
  const newer = await reservePhoto(user, subject, "jpg", "2".repeat(64));
  const theirUpload = await reservePhoto(
    other,
    otherSubject,
    "jpg",
    "3".repeat(64),
  );
  assert.ok(newer && theirUpload);
  assert.notEqual(older.id, newer.id);
  assert.equal(await promotePhoto(processing, subject), false);
  assert.equal((await readPhotoState(other))?.latest?.id, theirUpload.id);
  assert.equal((await readActivePhoto(user))?.mode, "LEGACY");
  const ready = await recordPhotoSource(newer, { sourceETag, sourceVersion });
  assert.ok(ready);
  assert.equal(await promotePhoto(ready, otherSubject), undefined);
  assert.equal(await promotePhoto(ready, subject), true);
  assert.equal(await promotePhoto(ready, subject), true);
  assert.equal((await readActivePhoto(user))?.id, newer.id);
  assert.equal((await readActivePhoto(other))?.id, null);

  const pending = await reservePhoto(user, subject, "jpg", "4".repeat(64));
  assert.ok(pending);
  const inFlight = await recordPhotoSource(pending, {
    sourceETag,
    sourceVersion,
  });
  assert.ok(inFlight);
  assert.equal((await readActivePhoto(user))?.id, newer.id);
  await removeAsyncPhoto(user, subject);
  assert.equal(await promotePhoto(inFlight, subject), false);
  assert.equal((await readActivePhoto(user))?.mode, "CLEARED");
  const expiring = await reservePhoto(user, subject, "jpg", "5".repeat(64));
  assert.ok(expiring);
  const expired = uploads.get(expiring.id);
  assert.ok(expired);
  expired[8] = "2020-01-01T00:00:00Z";
  assert.equal((await checkAsyncPhoto(user, subject)).status, "error");
  assert.equal((await readPhotoState(user))?.latest?.status, "EXPIRED");
});

test("Account recovery verifies an ambiguous upload and preserves active reads during write rollback", async (t) => {
  const image = await imageBytes;
  const photo = () => new File([new Uint8Array(image)], "fixture.jpg");
  const pair = generateKeyPairSync("ed25519");
  Object.assign(process.env, {
    TASK2_PHOTO_STATE_ENABLED: "true",
    TASK2_ASYNC_PHOTOS_ENABLED: "true",
    AWS_REGION: "us-east-1",
    TASK2_ASSERTION_PRIVATE_KEY_B64: pair.privateKey
      .export({ type: "pkcs8", format: "der" })
      .toString("base64"),
    TASK2_ASSERTION_KEY_ID: "fixture",
    AWS_STORAGE_BUCKET: "dms-app-storage",
  });
  t.after(() => {
    for (const name of [
      "TASK2_PHOTO_STATE_ENABLED",
      "TASK2_ASYNC_PHOTOS_ENABLED",
      "AWS_REGION",
      "TASK2_ASSERTION_PRIVATE_KEY_B64",
      "TASK2_ASSERTION_KEY_ID",
      "AWS_STORAGE_BUCKET",
    ])
      delete process.env[name];
  });
  let uncertain = true;
  let mismatch = false;
  let directResult: "processing" | "verified" | "failed" = "processing";
  const directUploads = new Set();
  const reconcileFailures = [404, 503];
  const requests: string[] = [];
  t.mock.method(
    globalThis,
    "fetch",
    async (...[url, init]: Parameters<typeof fetch>) => {
      const path = new URL(String(url)).pathname;
      requests.push(path);
      const input = JSON.parse(String(init?.body));
      if (path === "/photo-uploads/stage") {
        if (input.contentLength) {
          assert.equal(input.contentLength, 5 * 1024 * 1024);
          assert.equal(input.bytesBase64, undefined);
          directUploads.add(input.uploadId);
          const key = photoKeys(user, input.uploadId, input.format).original;
          const url = new URL(
            `https://dms-app-storage.s3.us-east-1.amazonaws.com/${key}`,
          );
          url.searchParams.set("X-Amz-Expires", "120");
          url.searchParams.set("X-Amz-Signature", "fixture");
          const headers = photoUploadHeaders(
            input.format,
            input.sha256,
            input.contentLength,
          );
          url.searchParams.set(
            "X-Amz-SignedHeaders",
            ["host", "content-length", ...Object.keys(headers)]
              .sort()
              .join(";"),
          );
          return Response.json({
            url: url.href,
            expiresAt: new Date(Date.now() + 120_000).toISOString(),
          });
        }
        if (directUploads.has(input.uploadId))
          return Response.json({ sourceETag, sourceVersion });
        if (uncertain) {
          assert.equal(input.bytesBase64, image.toString("base64"));
          uncertain = false;
          throw new Error("Synthetic lost response");
        }
        if (!input.bytesBase64) {
          const status = reconcileFailures.shift();
          if (status) return new Response(null, { status });
          return Response.json({ sourceETag, sourceVersion });
        }
        return Response.json({ sourceETag, sourceVersion }, { status: 201 });
      }
      if (path === "/photo-uploads/check") {
        if (directUploads.has(input.uploadId))
          return Response.json({ state: directResult });
        return mismatch
          ? new Response(null, { status: 409 })
          : Response.json({ state: "verified" });
      }
      assert.equal(path, "/profile-photos/read");
      const resized = photoKeys(user, input.uploadId, "jpg").resized;
      return Response.json({
        url: `https://dms-app-storage.s3.us-east-1.amazonaws.com/${resized}?X-Amz-Expires=60&X-Amz-Signature=fixture`,
        expiresAt: when,
      });
    },
  );
  assert.equal(
    (await startAsyncPhoto(user, subject, photo())).status,
    "processing",
  );
  assert.equal((await readPhotoState(user))?.latest?.status, "STAGING");
  assert.equal((await accountPhotoDisplay(user, legacyKey)).override, false);
  for (const _status of [404, 503]) {
    assert.equal((await checkAsyncPhoto(user, subject)).status, "processing");
    assert.equal((await readPhotoState(user))?.latest?.status, "STAGING");
    assert.equal((await accountPhotoDisplay(user, legacyKey)).override, false);
  }
  assert.equal((await checkAsyncPhoto(user, subject)).status, "saved");
  const active = await readActivePhoto(user);
  assert.ok(active?.id);
  assert.equal(
    (await startAsyncPhoto(user, subject, photo())).status,
    "processing",
  );
  mismatch = true;
  assert.equal((await checkAsyncPhoto(user, subject)).status, "error");
  assert.equal((await readActivePhoto(user))?.id, active.id);

  const selection = {
    contentType: "image/jpeg",
    contentLength: 5 * 1024 * 1024,
    sha256: "1".repeat(64),
  };
  assert.equal(
    (
      await authorizeAsyncPhoto(user, subject, {
        ...selection,
        contentLength: selection.contentLength + 1,
      })
    ).status,
    "error",
  );
  assert.equal(
    (await authorizeAsyncPhoto(user, otherSubject, selection)).status,
    "error",
  );
  const direct = await authorizeAsyncPhoto(user, subject, selection);
  assert.equal(direct.status, "authorized");
  if (direct.status !== "authorized") return;
  const restored = (await readPhotoState(user))?.latest;
  assert.equal(restored?.id, direct.pendingPhoto.id);
  assert.equal(restored?.status, "STAGING");
  assert.equal(
    (await checkAsyncPhoto(user, subject, direct.pendingPhoto.id)).status,
    "processing",
  );
  assert.equal((await readActivePhoto(user))?.id, active.id);
  const latest = await authorizeAsyncPhoto(user, subject, selection);
  assert.equal(latest.status, "authorized");
  if (latest.status !== "authorized") return;
  assert.equal(
    (await checkAsyncPhoto(user, subject, direct.pendingPhoto.id)).status,
    "error",
  );
  directResult = "failed";
  assert.equal(
    (await checkAsyncPhoto(user, subject, latest.pendingPhoto.id)).status,
    "error",
  );
  assert.equal((await readPhotoState(user))?.latest?.status, "FAILED");
  assert.equal((await readActivePhoto(user))?.id, active.id);
  const successful = await authorizeAsyncPhoto(user, subject, selection);
  assert.equal(successful.status, "authorized");
  if (successful.status !== "authorized") return;
  directResult = "verified";
  assert.equal(
    (await checkAsyncPhoto(user, subject, successful.pendingPhoto.id)).status,
    "saved",
  );

  process.env.TASK2_ASYNC_PHOTOS_ENABLED = "false";
  assert.equal(asyncPhotoWritesEnabled(), false);
  const display = await asyncPhotoDisplay(user);
  assert.ok(
    display.override &&
      display.hasPhoto &&
      display.url?.includes(successful.pendingPhoto.id),
  );
  assert.equal((await accountPhotoDisplay(other, null)).override, false);
  assert.deepEqual(requests, [
    "/photo-uploads/stage",
    "/photo-uploads/stage",
    "/photo-uploads/stage",
    "/photo-uploads/stage",
    "/photo-uploads/check",
    "/photo-uploads/stage",
    "/photo-uploads/check",
    "/photo-uploads/stage",
    "/photo-uploads/stage",
    "/photo-uploads/check",
    "/photo-uploads/stage",
    "/photo-uploads/stage",
    "/photo-uploads/check",
    "/photo-uploads/stage",
    "/photo-uploads/stage",
    "/photo-uploads/check",
    "/profile-photos/read",
  ]);
});
