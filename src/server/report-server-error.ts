import "server-only";

import { getCognitoErrorCode } from "./aws/cognito-error-code";

const databaseCodes = new Set([
  "08001",
  "08006",
  "23502",
  "23503",
  "23505",
  "23514",
  "28P01",
  "3D000",
  "40001",
  "40P01",
  "42501",
  "42703",
  "42P01",
  "53300",
  "55P03",
  "57014",
  "57P01",
]);

function diagnosticCode(error: unknown) {
  // Driver wrappers can put the useful error code on a cause. Their
  // messages may include SQL parameters, personal data or credentials.
  let cause = error;
  for (let depth = 0; depth < 4 && cause instanceof Error; depth++) {
    if (
      "code" in cause &&
      typeof cause.code === "string" &&
      databaseCodes.has(cause.code)
    )
      return cause.code;
    const code = getCognitoErrorCode(cause);
    if (code !== "UNKNOWN_ERROR") return code;
    cause = cause.cause;
  }
  return "UNKNOWN_ERROR";
}

export function reportServerError(operation: string, error: unknown) {
  console.warn(operation, { code: diagnosticCode(error) });
}
