import "server-only";

const SAFE_COGNITO_ERROR_CODES = new Set([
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

export function isSafeCognitoErrorCode(code: string): boolean {
  return SAFE_COGNITO_ERROR_CODES.has(code);
}

export function getCognitoErrorCode(error: unknown): string {
  if (error instanceof Error) {
    const code = "code" in error ? error.code : undefined;
    if (typeof code === "string" && isSafeCognitoErrorCode(code)) return code;
    if (isSafeCognitoErrorCode(error.name)) return error.name;
  }
  return "UNKNOWN_ERROR";
}
