import assert from "node:assert/strict";
import { generateKeyPairSync, sign } from "node:crypto";
import { beforeEach, test } from "node:test";
import { SimpleFetcher } from "aws-jwt-verify/https";
import { createReportReadHandler, signReportObject } from "./index.mjs";

const owner = "550e8400-e29b-41d4-a716-446655440001";
const otherOwner = "550e8400-e29b-41d4-a716-446655440002";
const subject = "01234567-89ab-fdef-0123-456789abcdef";
const otherSubject = "01234567-89ab-4def-8123-456789abcdef";
const reportId = "550e8400-e29b-81d4-a716-446655440004";
const fileKey = `task2/reports/${owner}/${reportId}.csv`;
const pool = "us-east-1_ReportReadsTest";
const client = "syntheticreportclient";
const issuer = `https://cognito-idp.us-east-1.amazonaws.com/${pool}`;
const settings = {
  TASK2_API_ENABLED: "true",
  APP_ROLE_ARN: "arn:aws:iam::000000000000:role/LabRole",
  COGNITO_USER_POOL_ID: pool,
  COGNITO_CLIENT_ID: client,
  REPORT_OWNERSHIP_FUNCTION_ARN:
    "arn:aws:lambda:us-east-1:000000000000:function:dms-report-export",
};
const { privateKey, publicKey } = generateKeyPairSync("rsa", {
  modulusLength: 2048,
});
const wrongKey = generateKeyPairSync("rsa", { modulusLength: 2048 }).privateKey;
const jwk = { ...publicKey.export({ format: "jwk" }), kid: "fixture" };

beforeEach((t) => {
  t.mock.method(SimpleFetcher.prototype, "fetch", async (url) => {
    assert.equal(url, `${issuer}/.well-known/jwks.json`);
    return Buffer.from(JSON.stringify({ keys: [jwk] }));
  });
});

function token(overrides = {}, key = privateKey) {
  const encode = (value) =>
    Buffer.from(JSON.stringify(value)).toString("base64url");
  const content = `${encode({ alg: "RS256", kid: jwk.kid })}.${encode({
    iss: issuer,
    client_id: client,
    sub: subject,
    exp: Math.floor(Date.now() / 1000) + 300,
    token_use: "access",
    "cognito:groups": ["PATIENT"],
    ...overrides,
  })}`;
  return `${content}.${sign("RSA-SHA256", Buffer.from(content), key).toString("base64url")}`;
}

function event(operation, input, jwt = token()) {
  const rawPath = `/report-reads/${operation}`;
  return {
    rawPath,
    routeKey: `POST ${rawPath}`,
    body: JSON.stringify(input),
    headers: { "x-dms-cognito-access-token": jwt },
    requestContext: {
      http: { method: "POST" },
      authorizer: {
        iam: { userArn: "arn:aws:sts::000000000000:assumed-role/LabRole/test" },
      },
    },
  };
}

function row(id = owner) {
  return {
    patientId: { S: id },
    reportId: { S: reportId },
    status: { S: "Ready" },
    rangeStart: { S: "2026-12-17T17:00:00Z" },
    rangeEnd: { S: "2026-12-24T17:00:00Z" },
    createdAt: { S: "2026-12-24T17:00:00Z" },
    updatedAt: { S: "2026-12-24T17:01:00Z" },
    fileKey: { S: `task2/reports/${id}/${reportId}.csv` },
    authorizationDigest: { S: "private-fixture-digest" },
  };
}

function ownership(payload = "true") {
  return { StatusCode: 200, Payload: Buffer.from(payload) };
}

test("list verifies each subject against Export and queries only the owned partition", async () => {
  const owners = new Map([[otherSubject, otherOwner]]);
  const handler = createReportReadHandler(
    {
      invoke(input, options) {
        const payload = JSON.parse(Buffer.from(input.Payload).toString("utf8"));
        assert.equal(
          input.FunctionName,
          settings.REPORT_OWNERSHIP_FUNCTION_ARN,
        );
        assert.equal(input.InvocationType, "RequestResponse");
        assert.ok(options.abortSignal instanceof AbortSignal);
        assert.deepEqual(Object.keys(payload).sort(), [
          "operation",
          "patientId",
          "subject",
        ]);
        assert.equal(payload.operation, "verify-report-ownership.v1");
        return ownership(
          String(owners.get(payload.subject) === payload.patientId),
        );
      },
      query(input) {
        const id = input.ExpressionAttributeValues[":owner"].S;
        assert.equal(input.KeyConditionExpression, "patientId = :owner");
        assert.equal(input.ExclusiveStartKey.patientId.S, id);
        return { Items: [row(id)] };
      },
    },
    settings,
  );
  assert.equal(
    (await handler(event("list", { patientId: owner }))).statusCode,
    403,
  );
  owners.set(subject, owner);
  for (const [sub, patientId] of owners) {
    const response = await handler(
      event("list", { patientId, after: reportId }, token({ sub })),
    );
    assert.equal(response.statusCode, 200);
    assert.equal(
      JSON.parse(response.body).reports[0].generatedAt,
      "2026-12-24T17:01:00Z",
    );
    assert.doesNotMatch(
      response.body,
      /fileKey|task2\/reports|private-fixture-digest|X-Amz-/,
    );
    assert.equal(response.headers["cache-control"], "private, no-store");
  }
});

test("cross-patient list and download and unconfirmed ownership never reach storage", async (t) => {
  const query = t.mock.fn();
  const get = t.mock.fn();
  const sign = t.mock.fn();
  const warn = t.mock.method(console, "warn", () => {});
  const error = t.mock.method(console, "error", () => {});
  for (const [invoke, expected] of [
    [() => ownership("false"), 403],
    [() => ownership('{"owned":true}'), 503],
    [() => ({ ...ownership(), FunctionError: "Unhandled" }), 503],
    [() => ({ ...ownership(), StatusCode: 202 }), 503],
    [
      () => {
        throw new Error("private-fixture-error");
      },
      503,
    ],
  ]) {
    const handler = createReportReadHandler(
      { invoke, query, get, sign },
      settings,
    );
    for (const operation of ["list", "download"]) {
      const response = await handler(
        event(operation, {
          patientId: otherOwner,
          ...(operation === "download" && { reportId }),
        }),
      );
      assert.equal(response.statusCode, expected);
      assert.doesNotMatch(
        response.body,
        /private-fixture|X-Amz-|task2\/reports/,
      );
    }
  }
  for (const operation of [query, get, sign, warn, error])
    assert.equal(operation.mock.callCount(), 0);
});

test("gateway IAM and Cognito reject invalid callers, tokens and claims before invoking Export", async (t) => {
  const invoke = t.mock.fn(() => ownership());
  const handler = createReportReadHandler({ invoke }, settings);
  for (const jwt of [
    "",
    token({}, wrongKey),
    token({ exp: Math.floor(Date.now() / 1000) - 1 }),
    token({ iss: "https://synthetic.invalid" }),
    token({ client_id: "wrongclient" }),
    token({ token_use: "id", aud: client }),
    token({ "cognito:groups": ["DOCTOR"] }),
    token({ "cognito:groups": ["PATIENT", "ADMIN"] }),
    token({ sub: `${subject}\n` }),
  ]) {
    const response = await handler(event("list", { patientId: owner }, jwt));
    assert.equal(response.statusCode, 403);
    assert.deepEqual(JSON.parse(response.body), { error: "Access denied" });
  }
  const request = event("list", { patientId: owner });
  assert.equal(
    (
      await handler({
        ...request,
        requestContext: { http: { method: "POST" } },
      })
    ).statusCode,
    403,
  );
  assert.equal(
    (await handler({ ...request, rawPath: "/report-reads/download" }))
      .statusCode,
    404,
  );
  assert.equal(
    (await createReportReadHandler({ invoke }, {})(request)).statusCode,
    503,
  );
  assert.equal(invoke.mock.callCount(), 0);
});

test("download preserves the bounded S3 missing-object check and rejects unusable records", async (t) => {
  const object = { Bucket: "dms-app-storage", Key: fileKey };
  const sign = t.mock.fn(() => ({ url: "fixture-signed-url" }));
  const input = event("download", { patientId: owner, reportId });
  for (const [metadata, httpStatusCode, found, truncated, expected] of [
    [row(), 200, [], false, 200],
    [{ ...row(), status: { S: "Processing" } }, 200, [], false, 404],
    [{ ...row(), status: { S: "Failed" } }, 200, [], false, 404],
    [row(otherOwner), 200, [], false, 404],
    [{ ...row(), fileKey: { S: `${fileKey}.other` } }, 200, [], false, 404],
    [row(), 404, [], false, 404],
    [row(), 403, [], false, 404],
    [row(), 403, [`${fileKey}.other`], false, 404],
    [row(), 403, [fileKey], false, 503],
    [row(), 403, [`${fileKey}.other`], true, 503],
    [row(), 403, [], undefined, 503],
    [row(), 500, [], false, 503],
  ]) {
    const list = t.mock.fn((listInput) => {
      assert.deepEqual(listInput, {
        Bucket: object.Bucket,
        Prefix: fileKey,
        MaxKeys: 1,
      });
      return {
        Contents: found.map((Key) => ({ Key })),
        KeyCount: found.length,
        IsTruncated: truncated,
      };
    });
    const handler = createReportReadHandler(
      {
        invoke: () => ownership(),
        get: ({ Key }) => {
          assert.deepEqual(Key, {
            patientId: { S: owner },
            reportId: { S: reportId },
          });
          return { Item: metadata };
        },
        head(input) {
          assert.deepEqual(input, object);
          if (httpStatusCode === 200) return {};
          throw { $metadata: { httpStatusCode } };
        },
        list,
        sign,
      },
      settings,
    );
    assert.equal((await handler(input)).statusCode, expected);
    assert.equal(list.mock.callCount(), Number(httpStatusCode === 403));
  }
  assert.deepEqual(
    sign.mock.calls.map(({ arguments: args }) => args),
    [[object]],
  );
});

test("presigning uses a private CSV response and a 60-second expiry", async () => {
  const client = {};
  const object = { Bucket: "dms-app-storage", Key: fileKey };
  class GetObjectCommand {
    constructor(input) {
      this.input = input;
    }
  }
  let signedAt;
  const result = await signReportObject(
    client,
    GetObjectCommand,
    (store, command, options) => {
      assert.equal(store, client);
      assert.deepEqual(command.input, {
        ...object,
        ResponseCacheControl: "private, no-store",
        ResponseContentDisposition: "attachment; filename=glucose-report.csv",
        ResponseContentType: "text/csv; charset=utf-8",
      });
      assert.equal(options.expiresIn, 60);
      signedAt = Math.floor(options.signingDate.getTime() / 1000) * 1000;
      return "fixture-signed-url";
    },
    object,
  );
  assert.equal(Date.parse(result.expiresAt) - signedAt, 60_000);
  assert.equal(result.url, "fixture-signed-url");
});
