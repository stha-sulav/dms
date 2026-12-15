import { db, pool } from "@/db";

import { sql } from "drizzle-orm";

async function checkConnection() {
  try {
    const result = await db.execute(sql`
      SELECT
        current_database() AS database_name,
        current_user AS database_user,
        current_setting('server_version') AS version,
        NOW() AS server_time
    `);

    console.log("Database connection successful");
    console.table(result.rows);

    const tables = await db.execute(sql`
      SELECT table_name
      FROM information_schema.tables
      WHERE table_schema = 'public'
        AND table_type = 'BASE TABLE'
      ORDER BY table_name
    `);

    console.log("Available database tables:");
    console.table(tables.rows);

    console.log(`Total tables: ${tables.rows.length}`);

    if (tables.rows.length !== 13) {
      throw new Error("Expected exactly 13 public tables");
    }
  } catch (error) {
    console.error("Database verification failed:", error);
    process.exitCode = 1;
  } finally {
    await pool.end();
  }
}

checkConnection();
