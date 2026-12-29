import assert from "node:assert/strict";
import { generateKeyPairSync } from "node:crypto";
import { test } from "node:test";
import sharp from "sharp";
import { createPhotoOperationsHandler } from "./dms-photo-operations/index.mjs";
import {
  routes,
  sha256,
  signAssertion,
  verifyAssertion,
} from "./task2-shared/assertions.mjs";
import {
  maxPhotoBytes,
  photoFailureType,
  photoKeys,
} from "./task2-shared/photo-image.mjs";

const pair = generateKeyPairSync("ed25519");
const privateKeyPem = pair.privateKey.export({ type: "pkcs8", format: "pem" });
const publicKeys = {
  fixture: pair.publicKey.export({ type: "spki", format: "pem" }),
};
const owner = "550e8400-e29b-41d4-a716-446655440001";
const otherOwner = "550e8400-e29b-41d4-a716-446655440002";
const uploadId = "550e8400-e29b-41d4-a716-446655440003";
const settings = {
  TASK2_API_ENABLED: "true",
  APP_ROLE_ARN: "arn:aws:iam::000000000000:role/lab/TestWeb",
  TASK2_ASSERTION_PUBLIC_KEYS: JSON.stringify(publicKeys),
};
const sign = (path, body, overrides = {}) =>
  signAssertion({
    privateKey: privateKeyPem,
    kid: "fixture",
    audience: path.startsWith("/report-reads/")
      ? "report-read"
      : "photo-operations",
    path,
    owner,
    body,
    ...overrides,
  });
function event(path, input, overrides = {}) {
  const body = JSON.stringify(input);
  return {
    routeKey: `POST ${path}`,
    rawPath: path,
    body,
    headers: { "x-dms-assertion": sign(path, body, overrides) },
    requestContext: {
      http: { method: "POST" },
      authorizer: {
        iam: {
          userArn: "arn:aws:sts::000000000000:assumed-role/TestWeb/fixture",
        },
      },
    },
  };
}

test("assertions require the expected key, owner, audience, operation, exact bytes and expiry", () => {
  const path = routes.reportList;
  const token = sign(path, "{}", { now: 1000 });
  const input = {
    token,
    publicKeys,
    audience: "report-read",
    operation: `POST ${path}`,
    body: "{}",
    now: 1001,
  };
  assert.equal(verifyAssertion(input), owner);
  for (const overrides of [
    { now: 1045 },
    { now: 990 },
    { audience: "photo-operations" },
    { operation: `POST ${routes.reportDownload}` },
    { body: "{ }" },
    { publicKeys: {} },
    { token: token.replace(/\.[^.]+$/, ".invalid") },
    { token: token.replace(/^[^.]+\./, "invalid.") },
  ])
    assert.equal(verifyAssertion({ ...input, ...overrides }), null);
  assert.throws(() => sign(path, "{}", { owner: "invalid" }));
});

const bucket = "dms-app-storage";
const s3Error = (httpStatusCode) => ({ $metadata: { httpStatusCode } });
const listing = (keys, IsTruncated = false) => ({
  IsTruncated,
  KeyCount: keys.length,
  ...(keys.length > 0 && { Contents: keys.map((Key) => ({ Key })) }),
});

const photoInput = { uploadId, format: "jpg" };
const etag = "a".repeat(32);
const digest = "b".repeat(64);
const version = "fixture-1";
const keys = photoKeys(owner, uploadId, photoInput.format);

for (const route of [
  {
    path: routes.photoStage,
    input: { ...photoInput, sha256: digest },
    key: keys.original,
    create: createPhotoOperationsHandler,
    metadata: {
      ETag: `"${etag}"`,
      VersionId: version,
      ContentType: "image/jpeg",
      ContentLength: 20,
      Metadata: { sha256: digest },
    },
    missing: 404,
  },
  {
    path: routes.photoCheck,
    input: { ...photoInput, sourceETag: etag, sourceVersion: version },
    key: keys.resized,
    create: createPhotoOperationsHandler,
    metadata: {
      ContentType: "image/webp",
      Metadata: { "source-etag": etag, "source-version": version },
    },
    missing: 200,
    checks: true,
  },
  {
    path: routes.photoRead,
    input: photoInput,
    key: keys.resized,
    create: createPhotoOperationsHandler,
    metadata: { ContentType: "image/webp" },
    missing: 404,
    signs: true,
  },
]) {
  test(`${route.path} separates missing objects from denied reads and retries`, async () => {
    const calls = [];
    let headStatus;
    let listResults;
    const listInput = { Bucket: bucket, Prefix: route.key, MaxKeys: 1 };
    const headInput = { Bucket: bucket, Key: route.key };
    const handler = route.create(
      {
        head(input) {
          calls.push(["HEAD", input]);
          if (headStatus !== 200) throw s3Error(headStatus);
          return route.metadata;
        },
        list(input) {
          calls.push(["LIST", input]);
          const result = listResults.shift();
          if (typeof result === "number") throw s3Error(result);
          return result;
        },
        sign(input) {
          calls.push(["SIGN", input]);
          return { url: "synthetic" };
        },
      },
      settings,
    );
    for (const scenario of [
      { status: 404, expected: route.missing },
      { status: 403, response: listing([]), expected: route.missing },
      {
        status: 403,
        response: listing([`${route.key}.longer`]),
        expected: route.missing,
      },
      { status: 403, response: listing([route.key]), expected: 503 },
      { status: 403, response: 403, expected: 503 },
      { status: 403, response: 500, expected: 503 },
      { status: 403, response: null, expected: 503 },
      { status: 403, response: {}, expected: 503 },
      {
        status: 403,
        response: { ...listing([]), KeyCount: 1 },
        expected: 503,
      },
      { status: 403, response: listing(["unrelated/key"]), expected: 503 },
      {
        status: 403,
        response: { ...listing([]), NextContinuationToken: "unexpected" },
        expected: 503,
      },
      {
        status: 403,
        response: listing([`${route.key}.longer`], true),
        expected: 503,
      },
      { status: 429, expected: 503 },
      { status: 500, expected: 503 },
      { status: 200, expected: 200 },
    ]) {
      calls.length = 0;
      headStatus = scenario.status;
      listResults = route.checks ? [listing([route.key])] : [];
      if (scenario.status === 403) listResults.push(scenario.response);

      const response = await handler(event(route.path, route.input));
      assert.equal(
        response.statusCode,
        scenario.expected,
        JSON.stringify(scenario),
      );
      assert.deepEqual(calls, [
        ...(route.checks ? [["LIST", listInput]] : []),
        ["HEAD", headInput],
        ...(scenario.status === 403 ? [["LIST", listInput]] : []),
        ...(scenario.status === 200 && route.signs
          ? [["SIGN", headInput]]
          : []),
      ]);
      if (response.statusCode === 503)
        assert.deepEqual(JSON.parse(response.body), {
          error: "Operation unavailable",
        });
      if (route.checks && response.statusCode === 200)
        assert.equal(
          JSON.parse(response.body).state,
          scenario.status === 200 ? "verified" : "processing",
        );
    }
  });
}

test("photo staging is write-once and reconciles an ambiguous response by digest and owner", async () => {
  const etag = "a".repeat(32);
  const key = photoKeys(owner, uploadId, "jpg");
  const otherKey = photoKeys(otherOwner, uploadId, "jpg");
  const objects = new Map();
  let failAfterPut = true;
  const handler = createPhotoOperationsHandler(
    {
      put(input) {
        assert.equal(input.IfNoneMatch, "*");
        assert.equal(input.CacheControl, "private, no-store");
        if (objects.has(input.Key))
          throw { $metadata: { httpStatusCode: 412 } };
        objects.set(input.Key, {
          ...input,
          ContentLength: input.Body.length,
          ETag: `"${etag}"`,
          VersionId: "fixture-1",
        });
        if (failAfterPut) throw new Error("response lost");
        return objects.get(input.Key);
      },
      head: ({ Key }) => {
        if (!objects.has(Key)) throw s3Error(403);
        return objects.get(Key);
      },
      list: (input) => {
        const { Prefix } = input;
        assert.deepEqual(input, { Bucket: bucket, Prefix, MaxKeys: 1 });
        assert.ok(
          [key.resized, otherKey.original, otherKey.resized].includes(Prefix),
        );
        return listing(objects.has(Prefix) ? [Prefix] : []);
      },
      sign: ({ Key }) => ({ url: Key }),
    },
    settings,
  );
  const bytes = await sharp({
    create: { width: 8, height: 8, channels: 3, background: "white" },
  })
    .jpeg()
    .toBuffer();
  const original = {
    uploadId,
    format: "jpg",
    sha256: sha256(bytes),
    bytesBase64: bytes.toString("base64"),
  };
  assert.equal(
    (await handler(event(routes.photoStage, original))).statusCode,
    503,
  );
  const recover = { uploadId, format: "jpg", sha256: sha256(bytes) };
  const result = await handler(event(routes.photoStage, recover));
  assert.deepEqual(JSON.parse(result.body), {
    sourceETag: etag,
    sourceVersion: "fixture-1",
  });
  failAfterPut = false;
  assert.equal(
    (await handler(event(routes.photoStage, original))).statusCode,
    200,
  );
  assert.equal(
    (
      await handler(
        event(routes.photoStage, { ...recover, sha256: "0".repeat(64) }),
      )
    ).statusCode,
    409,
  );
  assert.equal(
    (await handler(event(routes.photoStage, recover, { owner: otherOwner })))
      .statusCode,
    404,
  );
  const check = {
    uploadId,
    format: "jpg",
    sourceETag: etag,
    sourceVersion: "fixture-1",
  };
  assert.equal(
    JSON.parse((await handler(event(routes.photoCheck, check))).body).state,
    "processing",
  );
  objects.set(key.resized, {
    ContentType: "image/webp",
    Metadata: { "source-etag": etag, "source-version": "fixture-1" },
  });
  assert.equal(
    JSON.parse((await handler(event(routes.photoCheck, check))).body).state,
    "verified",
  );
  assert.equal(
    (
      await handler(
        event(routes.photoCheck, { ...check, sourceVersion: "older" }),
      )
    ).statusCode,
    409,
  );
  assert.equal(
    (
      await handler(
        event(
          routes.photoRead,
          { uploadId, format: "jpg" },
          { owner: otherOwner },
        ),
      )
    ).statusCode,
    404,
  );
  assert.equal(
    JSON.parse(
      (await handler(event(routes.photoRead, { uploadId, format: "jpg" })))
        .body,
    ).url,
    key.resized,
  );
  assert.equal(objects.has(otherKey.original), false);
});

test("direct authorization binds the 5 MiB size, ownership, checksum, MIME and create-only precondition", async () => {
  const authorizations = [];
  const handler = createPhotoOperationsHandler(
    {
      signUpload(input, headers) {
        authorizations.push(input);
        const expected = [
          "host",
          "content-length",
          ...Object.keys(headers),
        ].sort();
        const url = new URL(
          `https://dms-app-storage.s3.us-east-1.amazonaws.com/${input.Key}`,
        );
        url.searchParams.set("X-Amz-SignedHeaders", expected.join(";"));
        return url.href;
      },
    },
    settings,
  );
  const input = {
    ...photoInput,
    sha256: digest,
    contentLength: 5 * 1024 * 1024,
  };
  const request = (body, options) => event(routes.photoStage, body, options);
  assert.equal((await handler(request(input))).statusCode, 200);
  assert.deepEqual(authorizations[0], {
    Bucket: bucket,
    Key: keys.original,
    ContentLength: 5 * 1024 * 1024,
    ContentType: "image/jpeg",
    IfNoneMatch: "*",
    CacheControl: "private, no-store",
    ChecksumSHA256: Buffer.from(digest, "hex").toString("base64"),
    Metadata: { sha256: digest, "upload-size": String(maxPhotoBytes) },
  });
  for (const contentLength of [maxPhotoBytes + 1, 0, -1, 1.5, "10"])
    assert.equal(
      (await handler(request({ ...input, contentLength }))).statusCode,
      413,
    );
  assert.equal(
    (await handler(request({ ...input, bytesBase64: "YQ==" }))).statusCode,
    400,
  );
  assert.equal(
    (await handler(request({ ...input, owner: otherOwner }))).statusCode,
    400,
  );
  const unsigned = request(input);
  delete unsigned.headers["x-dms-assertion"];
  assert.equal((await handler(unsigned)).statusCode, 403);
  const denied = request(input);
  delete denied.requestContext.authorizer;
  assert.equal((await handler(denied)).statusCode, 403);
  const tampered = request(input);
  tampered.body = JSON.stringify({ ...input, contentLength: 1 });
  assert.equal((await handler(tampered)).statusCode, 403);
  assert.equal(
    (await handler(request(input, { owner: otherOwner }))).statusCode,
    200,
  );
  assert.equal(authorizations.length, 2);
  assert.equal(
    authorizations[1].Key,
    photoKeys(otherOwner, uploadId, "jpg").original,
  );
});

test("direct staging verifies the stored checksum and length before returning source metadata", async () => {
  const input = { ...photoInput, sha256: digest };
  const original = {
    ETag: `"${etag}"`,
    VersionId: version,
    ContentType: "image/jpeg",
    ContentLength: maxPhotoBytes,
    Metadata: { sha256: digest, "upload-size": String(maxPhotoBytes) },
  };
  const output = {
    ContentType: photoFailureType,
    Metadata: { "source-etag": etag, "source-version": version },
  };
  let checksum = Buffer.from(digest, "hex").toString("base64");
  const handler = createPhotoOperationsHandler(
    {
      head(request) {
        if (request.Key === keys.resized) return output;
        if (request.Key !== keys.original) throw s3Error(404);
        if (!request.ChecksumMode) return original;
        assert.equal(request.IfMatch, original.ETag);
        assert.equal(request.ChecksumMode, "ENABLED");
        return { ...original, ChecksumSHA256: checksum };
      },
      list: () => listing([keys.resized]),
    },
    settings,
  );
  const reconcile = () => handler(event(routes.photoStage, input));
  assert.deepEqual(JSON.parse((await reconcile()).body), {
    sourceETag: etag,
    sourceVersion: version,
  });
  checksum = "wrong";
  assert.equal((await reconcile()).statusCode, 409);
  original.ContentLength++;
  assert.equal((await reconcile()).statusCode, 409);
  assert.equal(
    (await handler(event(routes.photoStage, input, { owner: otherOwner })))
      .statusCode,
    404,
  );
  const check = await handler(
    event(routes.photoCheck, {
      ...photoInput,
      sourceETag: etag,
      sourceVersion: version,
    }),
  );
  assert.deepEqual(JSON.parse(check.body), { state: "failed" });
  assert.equal(
    (await handler(event(routes.photoRead, photoInput))).statusCode,
    404,
  );
});
