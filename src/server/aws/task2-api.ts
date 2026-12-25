import "server-only";

import { Sha256 } from "@aws-crypto/sha256-js";
import { defaultProvider } from "@aws-sdk/credential-provider-node";
import { SignatureV4 } from "@smithy/signature-v4";
import {
  routes,
  signAssertion,
} from "../../../aws/task2-shared/assertions.mjs";
import { reportGatewayOrigin } from "../config/report-config";

const credentials = defaultProvider();
type Operation = keyof typeof routes;

export class Task2ApiError extends Error {
  constructor(readonly status: number) {
    super("Task 2 operation unavailable.");
  }
}

export const reportReadsEnabled = () =>
  process.env.TASK2_REPORT_READS_ENABLED === "true";
// Keep reading committed photos when writes are rolled back.
export const asyncPhotoStateEnabled = () =>
  process.env.TASK2_PHOTO_STATE_ENABLED === "true";
export const asyncPhotoWritesEnabled = () =>
  asyncPhotoStateEnabled() && process.env.TASK2_ASYNC_PHOTOS_ENABLED === "true";

export async function callTask2(
  operation: Operation,
  owner: string,
  input: object,
): Promise<unknown> {
  const reports = operation === "reportList" || operation === "reportDownload";
  if (
    !(reports
      ? reportReadsEnabled()
      : operation === "photoRead"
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
    audience: reports ? "report-read" : "photo-operations",
    path: url.pathname,
    owner,
    body,
  });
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
      "x-dms-assertion": assertion,
    },
    body,
  });
  const response = await fetch(url, {
    method: "POST",
    headers: signed.headers,
    body,
    cache: "no-store",
    redirect: "manual",
    signal: AbortSignal.timeout(12_000),
  });
  if (!response.ok) {
    void response.body?.cancel().catch(() => {});
    throw new Task2ApiError(response.status);
  }
  return response.json();
}

export function checkedObjectUrl(value: string, key: string) {
  const url = new URL(value);
  if (
    url.origin !== "https://dms-app-storage.s3.us-east-1.amazonaws.com" ||
    url.username ||
    url.password ||
    url.hash ||
    url.pathname !== `/${key}` ||
    url.searchParams.get("X-Amz-Expires") !== "60" ||
    !url.searchParams.has("X-Amz-Signature")
  )
    throw new Task2ApiError(503);
  return url.href;
}
