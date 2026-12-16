import { getTableName, is, sql, Table } from "drizzle-orm";
import { db, pool } from "@/db";
import * as schema from "@/db/schema";

async function checkConnection() {
  try {
    const result = await db.execute(sql`
      SELECT
        current_database() AS database_name,
        current_setting('server_version') AS version,
        NOW() AS server_time
    `);

    console.log("Database connection successful");
    console.table(result.rows);

    const tables = await db.execute<{ table_name: string }>(sql`
      SELECT table_name
      FROM information_schema.tables
      WHERE table_schema = 'public'
        AND table_type = 'BASE TABLE'
      ORDER BY table_name
    `);

    console.log("Available database tables:");
    console.table(tables.rows);

    console.log(`Total tables: ${tables.rows.length}`);

    const installed = new Set(tables.rows.map(({ table_name }) => table_name));
    const expected = [
      ...Object.values(schema)
        .filter((entry) => is(entry, Table))
        .map(getTableName),
      "public_patient_provisioning",
    ];
    const missing = expected.filter((name) => !installed.has(name));
    if (missing.length) {
      console.error(
        "Required database tables are missing:",
        missing.join(", "),
      );
      process.exitCode = 1;
    }
  } catch {
    console.error("Database verification failed");
    process.exitCode = 1;
  } finally {
    await pool.end();
  }
}

checkConnection();
