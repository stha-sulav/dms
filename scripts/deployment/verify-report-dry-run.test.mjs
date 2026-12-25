import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const verifier = fileURLToPath(
  new URL(
    "../../artifacts/aws/report-dry-run/verify-report-dry-run.cjs",
    import.meta.url,
  ),
);
const endpoint =
  "https://68tp2c1el7.execute-api.us-east-1.amazonaws.com/reports";
const dryRun = {
  mode: "DRY_RUN",
  rangeStart: "2026-12-14T15:56:53.919Z",
  rangeEnd: "2026-12-21T15:56:53.919Z",
  writes: 0,
  messages: 0,
};

function runVerifier(args, fixture) {
  const preload = `
    import assert from "node:assert/strict";
    import { EventEmitter } from "node:events";
    import http from "node:http";
    const fixture = ${JSON.stringify(fixture)};
    const profilePath = "/latest/meta-data/iam/security-credentials/";
    const metadata = [
      ["PUT", "/latest/api/token", "synthetic-metadata-token"],
      ["GET", profilePath, "SyntheticRole"],
      ["GET", profilePath + "SyntheticRole", JSON.stringify({
        AccessKeyId: "SYNTHETIC_REPORT_KEY",
        SecretAccessKey: "synthetic-signing-secret",
        Token: "synthetic-token",
        Expiration: new Date(Date.now() + 3_600_000).toISOString(),
      })],
    ];
    let metadataCalls = 0;
    http.request = (options) => {
      const [method, path, body] = metadata[metadataCalls++];
      assert.equal(options.hostname, "169.254.169.254");
      assert.equal(options.method, method);
      assert.equal(options.path, path);
      if (method === "GET") {
        assert.equal(options.headers["x-aws-ec2-metadata-token"], "synthetic-metadata-token");
      }
      const request = new EventEmitter();
      request.destroy = () => {};
      request.end = () => {
        const response = new EventEmitter();
        response.statusCode = 200;
        request.emit("response", response);
        response.emit("data", Buffer.from(body));
        response.emit("end");
      };
      return request;
    };
    let requests = 0;
    globalThis.fetch = async (url, init) => {
      requests++;
      assert.equal(String(url), ${JSON.stringify(endpoint)});
      assert.equal(init.method, "POST");
      assert.equal(init.redirect, "manual");
      assert.match(init.headers.authorization, /^AWS4-HMAC-SHA256 /);
      assert.equal(init.headers["x-amz-security-token"], "synthetic-token");
      const { patientId, reportId, ...extra } = JSON.parse(init.body);
      const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
      assert.match(patientId, uuid);
      assert.match(reportId, uuid);
      assert.notEqual(patientId, reportId);
      assert.deepEqual(extra, {});
      return Response.json(
        fixture.live ? { status: "Processing", reportId } : fixture.payload,
        { status: fixture.httpStatus },
      );
    };
    process.on("exit", () => {
      assert.equal(metadataCalls, fixture ? metadata.length : 0);
      assert.equal(requests, fixture ? 1 : 0);
    });
  `;
  const result = spawnSync(
    process.execPath,
    [
      "--permission",
      `--allow-fs-read=${verifier}`,
      "--import",
      `data:text/javascript,${encodeURIComponent(preload)}`,
      verifier,
      ...args,
    ],
    {
      encoding: "utf8",
      env: fixture
        ? {
            AWS_REGION: "us-east-1",
            REPORT_API_URL: endpoint,
            AWS_CONFIG_FILE: `${verifier}.no-config`,
            AWS_SHARED_CREDENTIALS_FILE: `${verifier}.no-credentials`,
          }
        : {},
      timeout: 10_000,
    },
  );
  assert.ifError(result.error);
  assert.equal(result.signal, null);
  return {
    status: result.status,
    stdout: result.stdout.trim(),
    stderr: result.stderr.trim(),
  };
}

test("loads the packaged verifier without configuration or network access", () => {
  assert.deepEqual(runVerifier(["--check-load"], null), {
    status: 0,
    stdout: "PASS report verifier dependencies loaded",
    stderr: "",
  });
});

test("requires an explicit manual run", () => {
  assert.deepEqual(runVerifier([], null), {
    status: 1,
    stdout: "",
    stderr: "Usage: node verify-report-dry-run.cjs --run | --check-load",
  });
});

test("reports success after exactly one signed POST and a valid response", () => {
  assert.deepEqual(runVerifier(["--run"], { payload: dryRun }), {
    status: 0,
    stdout: "PASS HTTP 200 DRY_RUN range=7 days writes=0 messages=0",
    stderr: "",
  });
});

for (const [name, fixture, failure] of [
  [
    "live response",
    { live: true, httpStatus: 202 },
    "unexpected live response",
  ],
  [
    "HTTP 202 with a dry-run body",
    { httpStatus: 202, payload: dryRun },
    "unknown/invalid-response",
  ],
  [
    "nonzero writes",
    { payload: { ...dryRun, writes: 1 } },
    "unknown/invalid-response",
  ],
  [
    "nonzero messages",
    { payload: { ...dryRun, messages: 1 } },
    "unknown/invalid-response",
  ],
  [
    "a range off by one millisecond",
    { payload: { ...dryRun, rangeStart: "2026-12-14T15:56:53.920Z" } },
    "unknown/invalid-response",
  ],
  [
    "untrusted error details",
    { httpStatus: 403, payload: { error: "synthetic private details" } },
    "rejected/forbidden",
  ],
]) {
  test(`fails with sanitized output for ${name}`, () => {
    assert.deepEqual(runVerifier(["--run"], fixture), {
      status: 1,
      stdout: "",
      stderr: `FAIL report dry-run verification (${failure})`,
    });
  });
}
