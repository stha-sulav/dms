import pg from "pg";

export async function withReportPostgres(run) {
  const env = process.env;
  for (const name of [
    "DB_HOST",
    "DB_PORT",
    "DB_NAME",
    "DB_USER",
    "DB_PASSWORD",
  ])
    if (!env[name]) throw Error("Missing report database configuration");
  const client = new pg.Client({
    host: env.DB_HOST,
    port: Number(env.DB_PORT),
    database: env.DB_NAME,
    user: env.DB_USER,
    password: env.DB_PASSWORD,
    ssl: { rejectUnauthorized: true },
    connectionTimeoutMillis: 6000,
    statement_timeout: 5000,
  });
  try {
    await client.connect();
    return await run(client);
  } finally {
    await client.end().catch(() => {});
  }
}
