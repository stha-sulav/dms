import { execFile } from "node:child_process";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { readMigrationFiles } from "drizzle-orm/migrator";
import pg from "pg";

const DATABASE = "diabetes_management";
const USER = "postgres";
const PORT = 5432;
const PARAMETER = "/dms/production/database-url";
const REGION = "us-east-1";
const RDS_HOST =
  /^(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.){2,}us-east-1\.rds\.amazonaws\.com$/i;
const runAws = promisify(execFile);
export const migrationConfig = {
  migrationsFolder: fileURLToPath(new URL("./drizzle", import.meta.url)),
};

export class DeploymentError extends Error {}

async function retrieveUrl() {
  try {
    const { stdout } = await runAws(
      "aws",
      [
        "ssm",
        "get-parameter",
        "--name",
        PARAMETER,
        "--with-decryption",
        "--region",
        REGION,
        "--output",
        "json",
        "--no-cli-pager",
        "--no-cli-auto-prompt",
      ],
      {
        encoding: "utf8",
        timeout: 30_000,
        maxBuffer: 64 * 1024,
        env: {
          PATH: process.env.PATH,
          AWS_CONFIG_FILE: "/dev/null",
          AWS_SHARED_CREDENTIALS_FILE: "/dev/null",
          BOTO_CONFIG: "/dev/null",
        },
      },
    );
    const { Parameter } = JSON.parse(stdout);
    if (
      Parameter?.Type === "SecureString" &&
      Parameter.Name === PARAMETER &&
      typeof Parameter.Value === "string"
    ) {
      return Parameter.Value;
    }
  } catch {
    // CLI and JSON errors can contain secret-bearing output.
  }
  throw new DeploymentError(
    "Could not retrieve the SecureString from SSM using the instance role.",
  );
}

function connectionOptions(value, expectedHost, ca) {
  try {
    const url = new URL(value);
    const password = decodeURIComponent(url.password);
    const sslModes = url.searchParams.getAll("sslmode");
    if (
      ["postgres:", "postgresql:"].includes(url.protocol) &&
      url.hostname.toLowerCase() === expectedHost.toLowerCase() &&
      Number(url.port || PORT) === PORT &&
      decodeURIComponent(url.username) === USER &&
      decodeURIComponent(url.pathname) === `/${DATABASE}` &&
      password &&
      !url.hash &&
      (sslModes.length === 0 ||
        (sslModes.length === 1 && sslModes[0] === "verify-full"))
    ) {
      // Pass individual fields so no URL parameter can replace the TLS settings.
      return {
        host: expectedHost.toLowerCase(),
        port: PORT,
        database: DATABASE,
        user: USER,
        password,
        ssl: { ca, rejectUnauthorized: true, minVersion: "TLSv1.2" },
        sslnegotiation: "postgres",
        application_name: "dms-rds-migrations",
        connectionTimeoutMillis: 10_000,
        options:
          "-c search_path=public -c lock_timeout=5s -c statement_timeout=300s",
      };
    }
  } catch {
    // Parsing errors can include the original URL.
  }
  throw new DeploymentError(
    "SSM connection target or sslmode does not match the deployment configuration.",
  );
}

export async function withDatabase(run) {
  const expectedHost = process.env.DMS_RDS_HOST;
  if (!expectedHost || !RDS_HOST.test(expectedHost)) {
    throw new DeploymentError(
      "Set DMS_RDS_HOST to the expected us-east-1 RDS endpoint.",
    );
  }
  let ca;
  try {
    ca = readFileSync(
      process.env.DMS_RDS_CA_FILE || "us-east-1-bundle.pem",
      "utf8",
    );
    if (!ca.includes("-----BEGIN CERTIFICATE-----")) throw new Error();
  } catch {
    throw new DeploymentError(
      "Could not read the RDS CA bundle. Check DMS_RDS_CA_FILE.",
    );
  }

  const client = new pg.Client(
    connectionOptions(await retrieveUrl(), expectedHost, ca),
  );
  try {
    await client.connect();
    return await run(client);
  } finally {
    await client.end();
  }
}

export async function readOnly(client, run) {
  await client.query("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
  try {
    return await run();
  } finally {
    await client.query("ROLLBACK");
  }
}

export async function checkIdentity(client) {
  const {
    rows: [identity],
  } = await client.query(`
    SELECT current_database() AS database, session_user AS username,
           current_user AS effective_user, inet_server_port() AS port,
           current_setting('server_version_num')::int AS version,
           pg_is_in_recovery() AS replica,
           current_setting('default_transaction_read_only')::boolean AS default_read_only,
           ssl, s.version AS tls
    FROM pg_catalog.pg_stat_ssl AS s WHERE pid = pg_backend_pid()
  `);
  if (!identity?.ssl || !["TLSv1.2", "TLSv1.3"].includes(identity.tls)) {
    throw new DeploymentError("The database session is missing verified TLS.");
  }
  if (
    identity.database !== DATABASE ||
    identity.username !== USER ||
    identity.effective_user !== USER ||
    identity.port !== PORT
  ) {
    throw new DeploymentError(
      "The connected PostgreSQL session has an unexpected database, username or port.",
    );
  }
  if (identity.version < 180000 || identity.version >= 190000) {
    throw new DeploymentError("The migration package requires PostgreSQL 18.");
  }
  return identity;
}

export function loadMigrations(config = migrationConfig) {
  const journal = JSON.parse(
    readFileSync(`${config.migrationsFolder}/meta/_journal.json`, "utf8"),
  );
  const files = readMigrationFiles(config);
  if (
    journal.dialect !== "postgresql" ||
    (files.length !== 10 && files.length !== 11) ||
    journal.entries[8]?.tag !== "0009_public_patient_provisioning" ||
    journal.entries[9]?.tag !== "0010_profile_photo_uploads" ||
    (files.length === 11 &&
      journal.entries[10]?.tag !== "0011_notification_outbox") ||
    files.some(
      (file, i) =>
        !Number.isSafeInteger(file.folderMillis) ||
        (i > 0 && file.folderMillis <= files[i - 1].folderMillis),
    )
  ) {
    throw new DeploymentError(
      "The migration package has an unexpected journal.",
    );
  }
  return files.map((file, i) => ({ ...file, tag: journal.entries[i].tag }));
}

export async function inspectHistory(client, migrations) {
  const {
    rows: [tracking],
  } = await client.query(`
    SELECT c.relkind,
           coalesce(has_schema_privilege(n.oid, 'USAGE'), false) AS can_use_schema,
           coalesce(has_table_privilege(c.oid, 'SELECT'), false) AS can_read,
           (SELECT array_agg(a.attname::text || ':' || format_type(a.atttypid, a.atttypmod)
                             ORDER BY a.attname COLLATE "C")
            FROM pg_catalog.pg_attribute AS a
            WHERE a.attrelid = c.oid AND a.attnum > 0 AND NOT a.attisdropped)
             = ARRAY['created_at:bigint', 'hash:text', 'id:integer'] AS compatible_columns
    FROM (SELECT 1) AS required
    LEFT JOIN pg_catalog.pg_namespace AS n ON n.nspname = 'drizzle'
    LEFT JOIN pg_catalog.pg_class AS c ON c.relnamespace = n.oid AND c.relname = '__drizzle_migrations'
  `);
  if (!tracking.relkind) return { applied: [], pending: migrations };
  if (
    tracking.relkind !== "r" ||
    !tracking.can_use_schema ||
    !tracking.can_read ||
    !tracking.compatible_columns
  ) {
    throw new DeploymentError("Drizzle history is incompatible or unreadable.");
  }
  let applied;
  try {
    ({ rows: applied } = await client.query(`
      SELECT hash, created_at::text AS timestamp FROM drizzle.__drizzle_migrations
      ORDER BY created_at, id
    `));
  } catch {
    throw new DeploymentError(
      "Drizzle history columns are incompatible or unreadable.",
    );
  }
  if (
    applied.some(
      (row, i) =>
        !migrations[i] ||
        row.hash !== migrations[i].hash ||
        row.timestamp !== String(migrations[i].folderMillis),
    )
  ) {
    throw new DeploymentError(
      "Drizzle history is incompatible. Applied entries must match a contiguous journal prefix by hash and timestamp.",
    );
  }
  return { applied, pending: migrations.slice(applied.length) };
}

export async function checkPrivileges(client, identity, history) {
  if (!history.pending.length) return;
  const pendingNotifications = history.pending.some(
    ({ tag }) => tag === "0011_notification_outbox",
  );
  if (
    pendingNotifications &&
    (history.applied.length !== 10 || history.pending.length !== 1)
  )
    throw new DeploymentError(
      "Use the previously verified package to reach 0010 before applying 0011.",
    );
  if (identity.replica || identity.default_read_only) {
    throw new DeploymentError(
      "Pending migrations require a writable primary database.",
    );
  }
  const {
    rows: [access],
  } = await client.query(
    `
    SELECT has_database_privilege(current_database(), 'CREATE') AS create_schema,
           has_schema_privilege('public', 'USAGE') AND has_schema_privilege('public', 'CREATE') AS public_schema,
           has_language_privilege('plpgsql', 'USAGE') AS plpgsql,
           CASE WHEN to_regnamespace('drizzle') IS NOT NULL THEN
             has_schema_privilege('drizzle', 'USAGE') AND has_schema_privilege('drizzle', 'CREATE')
           ELSE true END AS drizzle_schema,
           CASE WHEN to_regclass('drizzle.__drizzle_migrations') IS NOT NULL THEN
             has_table_privilege('drizzle.__drizzle_migrations', 'INSERT')
             AND coalesce(has_sequence_privilege(pg_get_serial_sequence('drizzle.__drizzle_migrations', 'id'), 'USAGE'), false)
           ELSE true END AS ledger,
           CASE WHEN $1 AND to_regclass('public.users') IS NOT NULL THEN
             has_column_privilege('public.users', 'id', 'REFERENCES')
           ELSE true END AS photo_user_reference,
           CASE WHEN $2 THEN has_column_privilege('public.users', 'id', 'REFERENCES')
             AND has_column_privilege('public.care_assignments', 'id', 'REFERENCES')
           ELSE true END AS notification_references
  `,
    [
      history.pending.some(({ tag }) => tag === "0010_profile_photo_uploads"),
      pendingNotifications,
    ],
  );
  const missing = Object.keys(access).filter((role) => !access[role]);
  if (missing.length) {
    throw new DeploymentError(
      `Missing migration privileges: ${missing.join(", ")}.`,
    );
  }

  const alteredTables = {
    "0002_cognito_user_identity": ["users"],
    "0004_patient_health_onboarding": ["patient_profiles"],
    "0006_care_assignment_scope": ["care_assignments"],
    "0007_profile_details": ["users", "patient_profiles"],
    "0008_cognito_profile_cutover": ["patient_profiles"],
    "0009_public_patient_provisioning": ["public_patient_provisioning"],
    "0011_notification_outbox": ["users"],
  };
  const {
    rows: [ownership],
  } = await client.query(
    `
    SELECT coalesce(bool_and(pg_has_role(c.relowner, 'USAGE')), true) AS owns_targets
    FROM pg_catalog.pg_class AS c
    WHERE c.relnamespace = 'public'::regnamespace AND c.relkind = 'r'
      AND c.relname = ANY($1::text[])
  `,
    [history.pending.flatMap(({ tag }) => alteredTables[tag] ?? [])],
  );
  if (!ownership.owns_targets) {
    throw new DeploymentError(
      "The migration user must own existing tables targeted by the pending migrations.",
    );
  }
}

export function fail(label, error) {
  const cause = error?.cause ?? error;
  const code =
    typeof cause?.code === "string" && /^[A-Z0-9_]{1,64}$/.test(cause.code)
      ? cause.code
      : null;
  const compatibility =
    /^Incompatible public\.public_patient_provisioning: (?:invalid column (?:user_pool_id|cognito_sub|completed_at)|unexpected columns|unexpected constraints or unique indexes|expected a permanent, non-partitioned table|expected PRIMARY KEY \(user_pool_id, cognito_sub\) NOT DEFERRABLE)$/;
  const message =
    error instanceof DeploymentError
      ? error.message
      : code === "28P01" || code === "28000"
        ? "Database authentication failed."
        : code === "P0001" && compatibility.test(cause.message)
          ? cause.message
          : code
            ? `Database operation failed (${code}).`
            : "The operation could not complete. Check the package and connection configuration.";
  console.error(`FAIL ${label}. ${message}`);
  process.exitCode = 1;
}
