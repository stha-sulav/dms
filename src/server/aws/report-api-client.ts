import "server-only";

import { Sha256 } from "@aws-crypto/sha256-js";
import { defaultProvider } from "@aws-sdk/credential-provider-node";
import { SignatureV4 } from "@smithy/signature-v4";
import { z } from "zod";
import { readReportConfig } from "@/server/config/report-config";

const REQUEST_TIMEOUT_MS = 35_000;
const REPORT_WINDOW_MS = 7 * 24 * 60 * 60 * 1_000;
const credentials = defaultProvider();

const lowercaseUuid = z.uuid().refine((id) => id.toLowerCase() === id);
const requestSchema = z.strictObject({
  patientId: lowercaseUuid,
  reportId: lowercaseUuid,
});
const dryRunSchema = z
  .strictObject({
    mode: z.literal("DRY_RUN"),
    rangeStart: z.iso.datetime(),
    rangeEnd: z.iso.datetime(),
    writes: z.literal(0),
    messages: z.literal(0),
  })
  .refine(
    ({ rangeStart, rangeEnd }) =>
      Date.parse(rangeEnd) - Date.parse(rangeStart) === REPORT_WINDOW_MS,
  );
const liveResponseSchema = z.strictObject({
  reportId: lowercaseUuid,
  status: z.enum(["Processing", "Ready", "Failed"]),
});
const liveResults = {
  Processing: "processing",
  Ready: "ready",
  Failed: "failed",
} as const;

type RequestError =
  | {
      status: "request-error";
      outcome: "not-sent";
      reason: "invalid-request" | "invalid-config" | "signing-unavailable";
    }
  | {
      status: "request-error";
      outcome: "rejected";
      reason: "bad-request" | "forbidden";
    }
  | {
      status: "request-error";
      outcome: "unknown";
      reason:
        | "upstream-unavailable"
        | "unexpected-status"
        | "invalid-response"
        | "network-error"
        | "timeout"
        | "redirect";
    };

export type ReportRequestResult =
  | { status: "dry-run"; report: z.infer<typeof dryRunSchema> }
  | { status: "processing" | "ready" | "failed"; reportId: string }
  | RequestError;

export async function requestReport(
  input: unknown,
  accessToken?: string,
): Promise<ReportRequestResult> {
  const request = requestSchema.safeParse(input);
  if (!request.success)
    return {
      status: "request-error",
      outcome: "not-sent",
      reason: "invalid-request",
    };

  const config = readReportConfig();
  if (!config)
    return {
      status: "request-error",
      outcome: "not-sent",
      reason: "invalid-config",
    };

  const { region, url } = config;
  const body = JSON.stringify(request.data);
  const signer = new SignatureV4({
    credentials,
    region,
    service: "execute-api",
    sha256: Sha256,
  });
  const signed = await signer
    .sign({
      protocol: url.protocol,
      hostname: url.hostname,
      path: url.pathname,
      method: "POST",
      headers: {
        host: url.host,
        "content-type": "application/json",
        ...(accessToken && { "x-dms-cognito-access-token": accessToken }),
      },
      body,
    })
    .catch(() => null);
  if (!signed)
    return {
      status: "request-error",
      outcome: "not-sent",
      reason: "signing-unavailable",
    };

  const signal = AbortSignal.timeout(REQUEST_TIMEOUT_MS);
  const response = await fetch(url, {
    method: signed.method,
    headers: signed.headers,
    body,
    redirect: "manual",
    cache: "no-store",
    signal,
  }).catch(() => null);

  if (!response)
    return {
      status: "request-error",
      outcome: "unknown",
      reason: signal.aborted ? "timeout" : "network-error",
    };

  if (response.status !== 200 && response.status !== 202) {
    void response.body?.cancel().catch(() => {});
    if (response.status === 400 || response.status === 403)
      return {
        status: "request-error",
        outcome: "rejected",
        reason: response.status === 400 ? "bad-request" : "forbidden",
      };
    if (response.status === 503)
      return {
        status: "request-error",
        outcome: "unknown",
        reason: "upstream-unavailable",
      };
    return {
      status: "request-error",
      outcome: "unknown",
      reason:
        response.status >= 300 && response.status < 400
          ? "redirect"
          : "unexpected-status",
    };
  }

  const payload: unknown = await response.json().catch(() => null);
  if (signal.aborted)
    return { status: "request-error", outcome: "unknown", reason: "timeout" };

  if (response.status === 200) {
    const dryRun = dryRunSchema.safeParse(payload);
    if (dryRun.success) return { status: "dry-run", report: dryRun.data };
  }

  const live = liveResponseSchema.safeParse(payload);
  if (
    live.success &&
    live.data.reportId === request.data.reportId &&
    (response.status === 202) === (live.data.status === "Processing")
  )
    return {
      status: liveResults[live.data.status],
      reportId: live.data.reportId,
    };

  return {
    status: "request-error",
    outcome: "unknown",
    reason: "invalid-response",
  };
}
