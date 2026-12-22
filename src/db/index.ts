import { drizzle } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import { databaseConnectionOptions } from "./database-url";
import * as schema from "./schema";

const connectionOptions = databaseConnectionOptions(
  process.env.DATABASE_URL,
  process.env.DMS_RDS_CA_FILE,
);

const globalForDb = globalThis as unknown as {
  pgPool: Pool | undefined;
};

export const pool =
  globalForDb.pgPool ??
  new Pool({
    ...connectionOptions,
    max: 10,
    idleTimeoutMillis: 30000,
    connectionTimeoutMillis: 5000,
  });

if (process.env.NODE_ENV !== "production") {
  globalForDb.pgPool = pool;
}

export const db = drizzle(pool, { schema });
