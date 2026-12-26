export const VERIFY_REPORT_OWNERSHIP = "verify-report-ownership.v1";

// Cognito subjects stored in PostgreSQL UUID columns can have any version or variant bits.
export const isCognitoSubject = (value) =>
  typeof value === "string" &&
  value.length === 36 &&
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(value);
