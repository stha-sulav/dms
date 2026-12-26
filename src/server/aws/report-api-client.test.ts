import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { afterEach, beforeEach, test } from "node:test";
import { parseReportConfig } from "@/server/config/report-config";
import { requestReport } from "./report-api-client";
import { resolveCredentials } from "./report-api-client-test-setup.mjs";

const endpoint =
  "https://68tp2c1el7.execute-api.us-east-1.amazonaws.com/reports";
const region = "us-east-1";
const patientId = "550e8400-e29b-41d4-a716-446655440000";
const reportId = "660e8400-e29b-41d4-a716-446655440001";
const request = { patientId, reportId };
const dryRun = {
  mode: "DRY_RUN",
  rangeStart: "2026-12-14T15:56:53.919Z",
  rangeEnd: "2026-12-21T15:56:53.919Z",
  writes: 0,
  messages: 0,
};

const originalConfig = {
  REPORT_API_URL: process.env.REPORT_API_URL,
  AWS_REGION: process.env.AWS_REGION,
};

beforeEach(() => {
  process.env.REPORT_API_URL = endpoint;
  process.env.AWS_REGION = region;
});

afterEach(() => {
  for (const [key, value] of Object.entries(originalConfig)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
});

test("accepts the confirmed API endpoint and signing region", () => {
  assert.deepEqual(
    parseReportConfig({ AWS_REGION: region, REPORT_API_URL: endpoint }),
    { region, url: new URL(endpoint) },
  );
});

test("reports missing runtime configuration without attempting a request", async (t) => {
  delete process.env.REPORT_API_URL;
  const fetch = t.mock.method(globalThis, "fetch", async () =>
    Response.error(),
  );
  assert.deepEqual(await requestReport(request), {
    status: "request-error",
    outcome: "not-sent",
    reason: "invalid-config",
  });
  assert.equal(fetch.mock.callCount(), 0);
});

test("rejects a different or missing AWS region", () => {
  for (const AWS_REGION of ["us-west-2", undefined])
    assert.equal(
      parseReportConfig({ AWS_REGION, REPORT_API_URL: endpoint }),
      null,
    );
});

test("rejects invalid destinations, routes and URL components", () => {
  for (const REPORT_API_URL of [
    "invalid URL",
    endpoint.replace("https:", "http:"),
    endpoint.replace("us-east-1", "us-west-2"),
    endpoint.replace("68tp2c1el7", "anotherapi"),
    endpoint.replace("amazonaws.com", "amazonaws.com.example.test"),
    endpoint.replace("/reports", "/stage/reports"),
    endpoint.replace("/reports", "/other/../reports"),
    endpoint.replace("/reports", ":443/reports"),
    endpoint.replace("/reports", ":8443/reports"),
    endpoint.replace("https://", "https://user:pass@"),
    `${endpoint}?`,
    `${endpoint}?x=1`,
    `${endpoint}#`,
    `${endpoint}#fragment`,
    `${endpoint}/`,
  ])
    assert.equal(
      parseReportConfig({ AWS_REGION: region, REPORT_API_URL }),
      null,
    );
});

test("rejects invalid, uppercase, missing or extra request fields", async (t) => {
  const fetch = t.mock.method(globalThis, "fetch", async () =>
    Response.error(),
  );
  for (const input of [
    { ...request, patientId: "invalid" },
    { ...request, reportId: "invalid" },
    { ...request, patientId: patientId.toUpperCase() },
    { ...request, reportId: reportId.toUpperCase() },
    { patientId },
    { ...request, dryRun: true },
  ])
    assert.deepEqual(await requestReport(input), {
      status: "request-error",
      outcome: "not-sent",
      reason: "invalid-request",
    });
  assert.equal(fetch.mock.callCount(), 0);
});

test("signs the exact JSON POST with SigV4 and the temporary session token", async (t) => {
  const fetch = t.mock.method(globalThis, "fetch", async () =>
    Response.json(dryRun),
  );

  assert.deepEqual(await requestReport(request, "synthetic.access.token"), {
    status: "dry-run",
    report: dryRun,
  });
  assert.equal(fetch.mock.callCount(), 1);
  const [url, init] = fetch.mock.calls[0].arguments;
  assert.equal(String(url), endpoint);
  assert.equal(init?.method, "POST");
  assert.equal(init?.redirect, "manual");
  assert.equal(init?.cache, "no-store");
  const body = JSON.stringify(request);
  assert.equal(init?.body, body);
  const headers = new Headers(init?.headers);
  assert.equal(headers.get("content-type"), "application/json");
  assert.equal(
    headers.get("x-dms-cognito-access-token"),
    "synthetic.access.token",
  );
  assert.equal(headers.get("host"), new URL(endpoint).host);
  assert.equal(
    headers.get("x-amz-content-sha256"),
    createHash("sha256").update(body).digest("hex"),
  );
  assert.equal(
    headers.get("x-amz-security-token"),
    "synthetic-report-session-token",
  );
  assert.match(
    headers.get("authorization") ?? "",
    /^AWS4-HMAC-SHA256 Credential=SYNTHETIC_REPORT_KEY\/\d{8}\/us-east-1\/execute-api\/aws4_request, SignedHeaders=content-type;host;x-amz-content-sha256;x-amz-date;x-amz-security-token;x-dms-cognito-access-token, Signature=[0-9a-f]{64}$/,
  );
});

for (const [httpStatus, upstreamStatus, status] of [
  [202, "Processing", "processing"],
  [200, "Ready", "ready"],
  [200, "Failed", "failed"],
] as const)
  test(`accepts ${upstreamStatus} with HTTP ${httpStatus}`, async (t) => {
    t.mock.method(globalThis, "fetch", async () =>
      Response.json(
        { reportId, status: upstreamStatus },
        { status: httpStatus },
      ),
    );
    assert.deepEqual(await requestReport(request), { status, reportId });
  });

test("rejects a response with a different report ID", async (t) => {
  t.mock.method(globalThis, "fetch", async () =>
    Response.json({ reportId: patientId, status: "Ready" }),
  );
  assert.deepEqual(await requestReport(request), {
    status: "request-error",
    outcome: "unknown",
    reason: "invalid-response",
  });
});

test("preserves an unknown outcome for malformed success responses", async (t) => {
  const fetch = t.mock.method(globalThis, "fetch", async () =>
    Response.error(),
  );
  for (const response of [
    new Response("not JSON"),
    Response.json({ reportId }),
    Response.json({ reportId, status: "Processing" }),
    Response.json({ reportId, status: "Ready" }, { status: 202 }),
    Response.json(dryRun, { status: 202 }),
    Response.json({ ...dryRun, writes: 1 }),
    Response.json({ ...dryRun, messages: 1 }),
    Response.json({ ...dryRun, rangeStart: "not a timestamp" }),
    Response.json({ ...dryRun, rangeEnd: dryRun.rangeStart }),
    Response.json({ ...dryRun, patientId }),
  ]) {
    fetch.mock.mockImplementationOnce(async () => response);
    assert.deepEqual(await requestReport(request), {
      status: "request-error",
      outcome: "unknown",
      reason: "invalid-response",
    });
  }
});

for (const [httpStatus, reason] of [
  [400, "bad-request"],
  [403, "forbidden"],
] as const)
  test(`returns a sanitized rejection for HTTP ${httpStatus}`, async (t) => {
    t.mock.method(globalThis, "fetch", async () =>
      Response.json(
        { error: `Private upstream details: ${patientId}` },
        { status: httpStatus },
      ),
    );
    assert.deepEqual(await requestReport(request), {
      status: "request-error",
      outcome: "rejected",
      reason,
    });
  });

test("keeps HTTP 503 dispatch outcomes unknown without retrying or exposing upstream data", async (t) => {
  const warn = t.mock.method(console, "warn", () => {});
  const error = t.mock.method(console, "error", () => {});
  const log = t.mock.method(console, "log", () => {});
  const fetch = t.mock.method(globalThis, "fetch", async () =>
    Response.error(),
  );
  for (const message of [
    "Missing configuration",
    "Dispatch rejected",
    "Dispatch unconfirmed",
    "Check existing report before retrying",
  ]) {
    fetch.mock.resetCalls();
    fetch.mock.mockImplementationOnce(async () =>
      Response.json(
        { message, patientId, detail: "synthetic-report-session-token" },
        { status: 503 },
      ),
    );
    assert.deepEqual(await requestReport(request), {
      status: "request-error",
      outcome: "unknown",
      reason: "upstream-unavailable",
    });
    assert.equal(fetch.mock.callCount(), 1);
  }
  assert.equal(
    warn.mock.callCount() + error.mock.callCount() + log.mock.callCount(),
    0,
  );
});

test("treats a network error as unknown and sends only one POST", async (t) => {
  const fetch = t.mock.method(globalThis, "fetch", async () => {
    throw new Error(`Sensitive diagnostic: ${patientId}`);
  });
  assert.deepEqual(await requestReport(request), {
    status: "request-error",
    outcome: "unknown",
    reason: "network-error",
  });
  assert.equal(fetch.mock.callCount(), 1);
});

test("bounds the request and preserves an unknown outcome after a timeout", async (t) => {
  const signal = AbortSignal.abort(
    new DOMException("Timed out", "TimeoutError"),
  );
  const timeout = t.mock.method(AbortSignal, "timeout", () => signal);
  const fetch = t.mock.method(globalThis, "fetch", async () => {
    throw signal.reason;
  });
  assert.deepEqual(await requestReport(request), {
    status: "request-error",
    outcome: "unknown",
    reason: "timeout",
  });
  assert.deepEqual(timeout.mock.calls[0].arguments, [35_000]);
  assert.equal(fetch.mock.callCount(), 1);
  assert.equal(fetch.mock.calls[0].arguments[1]?.signal, signal);
});

test("rejects a redirect without sending the signed request to its location", async (t) => {
  const fetch = t.mock.method(globalThis, "fetch", async () =>
    Response.redirect("https://untrusted.example.test/receiver", 307),
  );
  assert.deepEqual(await requestReport(request), {
    status: "request-error",
    outcome: "unknown",
    reason: "redirect",
  });
  assert.equal(fetch.mock.callCount(), 1);
  assert.equal(fetch.mock.calls[0].arguments[1]?.redirect, "manual");
});

test("returns a safe local error when AWS credentials are unavailable", async (t) => {
  resolveCredentials.mock.mockImplementationOnce(async () => {
    throw new Error("Sensitive credential provider diagnostic");
  });
  const fetch = t.mock.method(globalThis, "fetch", async () =>
    Response.error(),
  );
  assert.deepEqual(await requestReport(request), {
    status: "request-error",
    outcome: "not-sent",
    reason: "signing-unavailable",
  });
  assert.equal(fetch.mock.callCount(), 0);
});
