import "server-only";

import { Sha256 } from "@aws-crypto/sha256-js";
import { defaultProvider } from "@aws-sdk/credential-provider-node";
import { SignatureV4 } from "@smithy/signature-v4";
import {
  routes,
  signAssertion,
} from "../../../aws/task2-shared/assertions.mjs";
import {
  notificationAudience,
  notificationPath,
} from "../../../aws/task2-shared/notification-events.mjs";
import { reportGatewayOrigin } from "../config/report-config";

const credentials = defaultProvider();
type ReportOperation = "reportList" | "reportDownload";
type PhotoOperation = Exclude<keyof typeof routes, ReportOperation>;

export class Task2ApiError extends Error {
  constructor(readonly status: number) {
    super("Task 2 operation unavailable.");
  }
}

export const reportReadsEnabled = () =>
  process.env.TASK2_REPORT_READS_ENABLED === "true";
export const reportEmailPreferencesEnabled = () =>
  process.env.TASK2_REPORT_EMAIL_PREFERENCES_ENABLED === "true";
// Keep reading committed photos when writes are rolled back.
export const asyncPhotoStateEnabled = () =>
  process.env.TASK2_PHOTO_STATE_ENABLED === "true";
export const asyncPhotoWritesEnabled = () =>
  asyncPhotoStateEnabled() && process.env.TASK2_ASYNC_PHOTOS_ENABLED === "true";

export async function callTask2(
  operation: PhotoOperation,
  owner: string,
  input: object,
): Promise<unknown> {
  if (
    !(operation === "photoRead"
      ? asyncPhotoStateEnabled()
      : asyncPhotoWritesEnabled())
  )
    throw new Task2ApiError(503);
  const region = process.env.AWS_REGION;
  const encodedKey = process.env.TASK2_ASSERTION_PRIVATE_KEY_B64;
  const kid = process.env.TASK2_ASSERTION_KEY_ID;
  if (region !== "us-east-1" || !encodedKey || !kid)
    throw new Task2ApiError(503);
  const privateKey = Buffer.from(encodedKey, "base64");
  if (privateKey.toString("base64") !== encodedKey)
    throw new Task2ApiError(503);
  const url = new URL(routes[operation], reportGatewayOrigin);
  const body = JSON.stringify(input);
  const assertion = signAssertion({
    privateKey,
    kid,
    audience: "photo-operations",
    path: url.pathname,
    owner,
    body,
  });
  return signedPost(
    url,
    region,
    body,
    { "x-dms-assertion": assertion },
    12_000,
  );
}

export async function callReportRead(
  operation: ReportOperation,
  input: object,
  accessToken: string,
) {
  const region = process.env.AWS_REGION;
  if (!reportReadsEnabled() || region !== "us-east-1" || !accessToken)
    throw new Task2ApiError(503);
  return signedPost(
    new URL(routes[operation], reportGatewayOrigin),
    region,
    JSON.stringify(input),
    { "x-dms-cognito-access-token": accessToken },
    25_000,
  );
}

export async function callReportEmailPreferences(
  patientId: string,
  accessToken: string,
  action: "status" | "enable" | "disable",
): Promise<unknown> {
  const region = process.env.AWS_REGION;
  if (
    !reportEmailPreferencesEnabled() ||
    region !== "us-east-1" ||
    !accessToken
  )
    throw new Task2ApiError(503);
  return signedPost(
    new URL("/report-email/preferences", reportGatewayOrigin),
    region,
    JSON.stringify({
      patientId,
      action,
      ...(action === "enable" && { consent: true }),
    }),
    { "x-dms-cognito-access-token": accessToken },
    25_000,
  );
}

async function signedPost(
  url: URL,
  region: string,
  body: string,
  headers: Record<string, string>,
  timeout: number,
): Promise<unknown> {
  const signed = await new SignatureV4({
    credentials,
    region,
    service: "execute-api",
    sha256: Sha256,
  }).sign({
    protocol: url.protocol,
    hostname: url.hostname,
    path: url.pathname,
    method: "POST",
    headers: {
      host: url.host,
      "content-type": "application/json",
      ...headers,
    },
    body,
  });
  const response = await fetch(url, {
    method: "POST",
    headers: signed.headers,
    body,
    cache: "no-store",
    redirect: "manual",
    signal: AbortSignal.timeout(timeout),
  });
  if (!response.ok) {
    void response.body?.cancel().catch(() => {});
    throw new Task2ApiError(response.status);
  }
  return response.json();
}

export async function publishNotificationAttempt(input: {
  version: 1;
  type: string;
  eventId: string;
  attemptId: string;
}) {
  const region = process.env.AWS_REGION;
  const encodedKey = process.env.TASK2_ASSERTION_PRIVATE_KEY_B64;
  const kid = process.env.TASK2_ASSERTION_KEY_ID;
  if (region !== "us-east-1" || !encodedKey || !kid)
    throw new Task2ApiError(503);
  const privateKey = Buffer.from(encodedKey, "base64");
  if (privateKey.toString("base64") !== encodedKey)
    throw new Task2ApiError(503);
  const body = JSON.stringify(input);
  const assertion = signAssertion({
    privateKey,
    kid,
    audience: notificationAudience,
    path: notificationPath,
    owner: input.eventId,
    body,
  });
  const result = await signedPost(
    new URL(notificationPath, reportGatewayOrigin),
    region,
    body,
    { "x-dms-assertion": assertion },
    8_000,
  );
  if (
    !result ||
    typeof result !== "object" ||
    !("status" in result) ||
    result.status !== "accepted"
  )
    throw new Task2ApiError(503);
}

export function checkedObjectUrl(value: string, key: string, expiresIn = 60) {
  const url = new URL(value);
  if (
    url.origin !== "https://dms-app-storage.s3.us-east-1.amazonaws.com" ||
    url.username ||
    url.password ||
    url.hash ||
    url.pathname !== `/${key}` ||
    url.searchParams.get("X-Amz-Expires") !== String(expiresIn) ||
    !url.searchParams.has("X-Amz-Signature")
  )
    throw new Task2ApiError(503);
  return url.href;
}
