import "server-only";

import { Sha256 } from "@aws-crypto/sha256-js";
import { defaultProvider } from "@aws-sdk/credential-provider-node";
import { SignatureV4 } from "@smithy/signature-v4";

const DOWNLOAD_TTL_SECONDS = 60;
const credentials = defaultProvider();
const objectKeyPattern = /^profile-photos\/[0-9a-f-]{36}\/[0-9a-f-]{36}\.webp$/;

const s3ErrorCodes = new Set([
  "AccessDenied",
  "AuthorizationHeaderMalformed",
  "ExpiredToken",
  "InvalidAccessKeyId",
  "InvalidToken",
  "NoSuchBucket",
  "PermanentRedirect",
  "RequestTimeTooSkewed",
  "SignatureDoesNotMatch",
  "SlowDown",
]);

export class ProfilePhotoStorageError extends Error {
  constructor(
    readonly code: string,
    readonly status?: number,
  ) {
    super("Profile photo storage failed.");
  }
}

async function readS3ErrorCode(response: Response) {
  const reader = response.body?.getReader();
  if (!reader) return;
  const decoder = new TextDecoder();
  let remaining = 4_096;
  let body = "";
  try {
    while (remaining > 0) {
      const { done, value } = await reader.read();
      if (done) break;
      const chunk = value.subarray(0, remaining);
      remaining -= chunk.length;
      body += decoder.decode(chunk, { stream: true });
      const match = /<Code>([A-Za-z]+)<\/Code>/.exec(body);
      if (match) return s3ErrorCodes.has(match[1]) ? match[1] : undefined;
    }
  } catch {
    // The HTTP status still identifies the failed request.
  } finally {
    await reader.cancel().catch(() => {});
  }
}

function storageRequest(key: string) {
  const bucket = process.env.AWS_STORAGE_BUCKET;
  if (!bucket || !/^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/.test(bucket)) {
    throw new ProfilePhotoStorageError("InvalidStorageBucket");
  }

  const region = process.env.AWS_REGION;
  if (
    !region ||
    !/^[a-z]{2}(?:-[a-z]+)+-[0-9]+$/.test(region) ||
    !objectKeyPattern.test(key)
  ) {
    throw new ProfilePhotoStorageError("InvalidStorageRegionOrKey");
  }

  const protocol = "https:";
  const hostname = `${bucket}.s3.${region}.amazonaws.com`;
  const path = `/${key}`;
  const signer = new SignatureV4({
    credentials,
    region,
    service: "s3",
    sha256: Sha256,
    uriEscapePath: false,
  });
  return {
    signer,
    url: new URL(path, `${protocol}//${hostname}`),
    request: { protocol, hostname, path, headers: { host: hostname } },
  };
}

export async function putProfilePhoto(
  key: string,
  image: Uint8Array<ArrayBuffer>,
) {
  const { request, signer, url } = storageRequest(key);
  const signed = await signer.sign({
    ...request,
    method: "PUT",
    headers: {
      ...request.headers,
      "cache-control": "private, no-store",
      "content-type": "image/webp",
      "if-none-match": "*",
    },
    body: image,
  });
  const response = await fetch(url, {
    method: signed.method,
    headers: signed.headers,
    body: image,
    redirect: "manual",
    cache: "no-store",
    signal: AbortSignal.timeout(10_000),
  });
  if (!response.ok) {
    const code = await readS3ErrorCode(response);
    throw new ProfilePhotoStorageError(
      code ?? "S3UploadRejected",
      response.status,
    );
  }
}

export async function signProfilePhotoRead(key: string) {
  const { request, signer, url } = storageRequest(key);
  const signed = await signer.presign(
    {
      ...request,
      method: "GET",
      headers: {
        ...request.headers,
        "x-amz-content-sha256": "UNSIGNED-PAYLOAD",
      },
    },
    { expiresIn: DOWNLOAD_TTL_SECONDS },
  );
  for (const [name, values] of Object.entries(signed.query ?? {})) {
    for (const value of Array.isArray(values) ? values : [values]) {
      if (value !== null) url.searchParams.append(name, value);
    }
  }
  return url.toString();
}
