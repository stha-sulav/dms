import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { databaseConnectionOptions, requireDatabaseUrl } from "./database-url";

test("database configuration accepts PostgreSQL URLs with encoded credentials and TLS options", () => {
  const url =
    "postgresql://synthetic:p%40ss@db.example.test:5432/dms?sslmode=verify-full";
  assert.equal(requireDatabaseUrl(url), url);
  assert.equal(
    requireDatabaseUrl("postgres://localhost/dms"),
    "postgres://localhost/dms",
  );
});

test("RDS options explicitly supply the CA and remove the URL TLS option", () => {
  const caFile = fileURLToPath(import.meta.url);
  const base = "postgresql://synthetic:p%40ss@db.example.test:5432/dms";
  assert.deepEqual(
    databaseConnectionOptions(`${base}?sslmode=verify-full&application_name=dms`, caFile),
    {
      connectionString: `${base}?application_name=dms`,
      ssl: { ca: readFileSync(caFile, "utf8"), rejectUnauthorized: true },
    },
  );
  assert.deepEqual(databaseConnectionOptions(base, undefined), { connectionString: base });
});

test("RDS options reject unsafe TLS modes and overrides before reading a CA", () => {
  for (const query of [
    "sslmode=disable",
    "sslmode=require",
    "sslmode=verify-full&sslmode=disable",
    "sslmode=verify-full&ssl=false",
    "sslmode=verify-full&sslrootcert=other.pem",
    "sslmode=verify-full&SSLMode=disable",
    "sslmode=verify-full&uselibpqcompat=true",
    "sslmode=verify-full&host=other.example.test",
  ]) {
    assert.throws(
      () => databaseConnectionOptions(`postgresql://synthetic@db.example.test/dms?${query}`, "missing-ca.pem"),
      { message: "RDS requires DATABASE_URL with sslmode=verify-full and no TLS or host overrides" },
    );
  }
});

test("database configuration rejects missing or blank values", () => {
  for (const value of [undefined, "   "])
    assert.throws(() => requireDatabaseUrl(value), {
      message: "DATABASE_URL is required",
    });
});

test("database configuration rejects malformed values without including credentials in the error", () => {
  for (const value of [
    "synthetic-password",
    "https://db.example.test/dms",
    "postgresql://synthetic:synthetic-password@bad host/dms",
    "postgresql:///dms",
    "postgresql://db.example.test/",
    "postgresql://synthetic:%FF@db.example.test/dms",
    "postgresql://db.example.test/dms#fragment",
  ]) {
    assert.throws(
      () => requireDatabaseUrl(value),
      (error) =>
        error instanceof Error &&
        error.message ===
          "DATABASE_URL must be a PostgreSQL URL with a host and database name" &&
        error.cause === undefined,
    );
  }
});
