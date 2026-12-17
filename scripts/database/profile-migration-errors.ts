const schema =
  "Check the target database and confirm migrations through 0007 are applied.";
const network =
  "Check whether this machine can reach the PostgreSQL host and port.";
const tls =
  "Check the database's TLS configuration and trusted CA certificate.";
const auth =
  "Check the database role and credentials configured in DATABASE_URL.";

const diagnostics = new Map([
  ["42703", schema],
  ["42P01", schema],
  [
    "42501",
    "The database role needs SELECT access to users and patient_profiles.",
  ],
  ["28P01", auth],
  ["28000", auth],
  ["3D000", "Check the database name configured in DATABASE_URL."],
  ["ENOTFOUND", "The PostgreSQL hostname could not be resolved."],
  ["EAI_AGAIN", "The PostgreSQL hostname could not be resolved."],
  ["ECONNREFUSED", network],
  ["ETIMEDOUT", network],
  ["EHOSTUNREACH", network],
  ["ENETUNREACH", network],
  ["ERR_TLS_CERT_ALTNAME_INVALID", tls],
  ["SELF_SIGNED_CERT_IN_CHAIN", tls],
  ["UNABLE_TO_VERIFY_LEAF_SIGNATURE", tls],
  ["CERT_HAS_EXPIRED", tls],
]);

export function postgresProfileDiagnostic(error: unknown): string {
  if (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    typeof error.code === "string"
  ) {
    const hint = diagnostics.get(error.code);
    if (hint) return `[${error.code}] ${hint}`;
  }
  if (
    error instanceof Error &&
    error.message === "Connection terminated due to connection timeout"
  )
    return `[connection timeout] ${network}`;
  return "Check DATABASE_URL, database connectivity, and SELECT permissions.";
}
