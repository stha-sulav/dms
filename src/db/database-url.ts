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
