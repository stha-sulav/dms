import { readFileSync } from "node:fs";

export function requireDatabaseUrl(value: string | undefined): string {
  if (!value?.trim()) throw new Error("DATABASE_URL is required");

  const connectionString = value.trim();
  try {
    const url = new URL(connectionString);
    if (
      /^postgres(?:ql)?:\/\//.test(connectionString) &&
      url.hostname &&
      url.pathname.length > 1 &&
      !url.hash
    ) {
      // Check percent encoding before node-postgres decodes the URL components.
      decodeURIComponent(connectionString);
      return connectionString;
    }
  } catch {
    // Parser errors can contain the original input, including credentials.
  }
  throw new Error(
    "DATABASE_URL must be a PostgreSQL URL with a host and database name",
  );
}
export function databaseConnectionOptions(
  value: string | undefined,
  caFile: string | undefined,
) {
  const connectionString = requireDatabaseUrl(value);
  if (caFile === undefined) return { connectionString };

  const url = new URL(connectionString);
  const sslModes = url.searchParams.getAll("sslmode");
  if (
    sslModes.length !== 1 ||
    sslModes[0] !== "verify-full" ||
    [...url.searchParams.keys()].some(
      (key) => key !== "sslmode" && /^(ssl|uselibpqcompat$|host(addr)?$)/i.test(key),
    )
  ) {
    throw new Error(
      "RDS requires DATABASE_URL with sslmode=verify-full and no TLS or host overrides",
    );
  }

  // pg replaces its explicit ssl options when the URL contains sslmode.
  url.searchParams.delete("sslmode");
  return {
    connectionString: url.toString(),
    ssl: { ca: readFileSync(caFile, "utf8"), rejectUnauthorized: true },
  };
}
