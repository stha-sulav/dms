import "server-only";

import { DatabaseError } from "pg";

const SAFE_ERROR_CODES = new Set([
  "AbortError",
  "AccessDenied",
  "AccessDeniedException",
  "CredentialsProviderError",
  "EAI_AGAIN",
  "ECONNREFUSED",
  "ECONNRESET",
  "ENETUNREACH",
  "ENOTFOUND",
  "ETIMEDOUT",
  "ExpiredToken",
  "ExpiredTokenException",
  "InternalErrorException",
  "InvalidParameterException",
  "InvalidSignatureException",
  "LimitExceededException",
  "NotAuthorizedException",
  "ResourceNotFoundException",
  "TimeoutError",
  "TooManyRequestsException",
  "UnrecognizedClientException",
  "UserNotFoundException",
]);

export function logProvisioningFailure(stage: string, code: string) {
  console.warn("Public patient provisioning", { stage, code });
}

function safeErrorCode(error: Error) {
  const code = "code" in error ? error.code : undefined;

  if (
    typeof code === "string" &&
    (SAFE_ERROR_CODES.has(code) ||
      (error instanceof DatabaseError && /^[0-9A-Z]{5}$/.test(code)))
  ) {
    return code;
  }
  if (SAFE_ERROR_CODES.has(error.name)) return error.name;
}

export function logProvisioningError(stage: string, error: unknown) {
  let code: string | undefined;
  if (error instanceof Error) {
    code = safeErrorCode(error);
    // Drizzle includes query parameters in its message and wraps the driver error.
    if (!code && error.cause instanceof Error)
      code = safeErrorCode(error.cause);
  }
  logProvisioningFailure(stage, code ?? "UNKNOWN_ERROR");
}
