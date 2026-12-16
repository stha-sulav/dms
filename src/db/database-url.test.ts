import assert from "node:assert/strict";
import { test } from "node:test";
import { requireDatabaseUrl } from "./database-url";

test("database configuration accepts PostgreSQL URLs with encoded credentials and TLS options", () => {
  const url =
    "postgresql://synthetic:p%40ss@db.example.test:5432/dms?sslmode=verify-full";
  assert.equal(requireDatabaseUrl(url), url);
  assert.equal(
    requireDatabaseUrl("postgres://localhost/dms"),
    "postgres://localhost/dms",
  );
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
