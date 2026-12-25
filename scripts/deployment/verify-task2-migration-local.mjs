import assert from "node:assert/strict";
import {
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import pg from "pg";
import { inspectCatalog } from "./rds-migrations/catalog.mjs";
import { verifyCatalog } from "./rds-migrations/catalog-baselines.mjs";
import {
  checkPrivileges,
  inspectHistory,
  loadMigrations,
} from "./rds-migrations/database.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const artifacts = join(root, "artifacts");
mkdirSync(artifacts, { recursive: true });
const output = mkdtempSync(join(artifacts, "task2-migration-evidence-"));
const config = { migrationsFolder: join(root, "drizzle") };
const prior = join(output, "0009-journal");
mkdirSync(join(prior, "meta"), { recursive: true });
const journal = JSON.parse(
  readFileSync(join(config.migrationsFolder, "meta/_journal.json"), "utf8"),
);
const migrations = loadMigrations(config);
const earlier = journal.entries.slice(0, -1);
for (const { tag } of earlier) {
  copyFileSync(
    join(config.migrationsFolder, `${tag}.sql`),
    join(prior, `${tag}.sql`),
  );
}
writeFileSync(
  join(prior, "meta/_journal.json"),
  JSON.stringify({ ...journal, entries: earlier }),
);

const clientOptions = {
  host: "127.0.0.1",
  port: 54910,
  user: "dms_synthetic",
  password: "synthetic-only",
  ssl: false,
  options: "-c search_path=public -c statement_timeout=20000",
  connectionTimeoutMillis: 3000,
};
const upgrade = new pg.Client({
  ...clientOptions,
  database: "dms_task2_release",
});
const fresh = new pg.Client({ ...clientOptions, database: "dms_task2_fresh" });
const [alice, bob, unknown, upload, second] = Array.from(
  { length: 5 },
  (_, i) => `10000000-0000-4000-8000-00000000000${i + 1}`,
);
const checks = [];
const digest = "a".repeat(64);

async function assertDisposable(client) {
  const {
    rows: [info],
  } = await client.query(`SELECT current_user AS name,
    current_database() AS db, current_setting('server_version_num')::int AS version,
    pg_catalog.inet_server_addr()::text AS host,
    (SELECT count(*)::int FROM pg_catalog.pg_tables WHERE schemaname IN ('public', 'drizzle')) AS tables`);
  assert.deepEqual(
    [info.name, info.db, info.host, info.tables],
    ["dms_synthetic", client.database, "127.0.0.1/32", 0],
  );
  assert.ok(info.version >= 180000 && info.version < 190000);
  return info.version;
}

async function snapshot(client, tables) {
  const results = {};
  for (const { name } of tables) {
    assert.match(name, /^[a-z_]+$/);
    const {
      rows: [snapshot],
    } = await client.query(`SELECT coalesce(
      jsonb_agg(to_jsonb(t) ORDER BY to_jsonb(t)), '[]'::jsonb) AS data FROM public.${name} AS t`);
    results[name] = snapshot.data;
  }
  return results;
}

const addUpload = (id, owner, generation) =>
  upgrade.query(
    `INSERT INTO profile_photo_uploads
  (id, user_id, generation, format, sha256, status, expires_at) VALUES
  ($1, $2, $3, 'png', $4, 'STAGING', now() + interval '1 hour')`,
    [id, owner, generation, digest],
  );
const addState = (owner, generation, mode, active = null) =>
  upgrade.query(
    `INSERT INTO profile_photo_state
  VALUES ($1, $2, $3, $4)`,
    [owner, generation, mode, active],
  );
async function rejects(operation, code, constraint) {
  await assert.rejects(operation, { code, constraint });
  checks.push(`Rejected by ${constraint} (${code})`);
}

try {
  await upgrade.connect();
  await fresh.connect();
  const postgresVersion = await assertDisposable(upgrade);
  await assertDisposable(fresh);
  await migrate(drizzle(upgrade), { migrationsFolder: prior });
  const legacy = await verifyCatalog(upgrade, 9);
  const history = await inspectHistory(upgrade, migrations);
  assert.deepEqual(
    history.pending.map(({ tag }) => tag),
    ["0010_profile_photo_uploads"],
  );
  await checkPrivileges(upgrade, {}, history);
  await upgrade.query(
    `INSERT INTO users (id, cognito_sub, full_name, photo_object_key)
    VALUES ($1, $1, 'Synthetic Legacy User', 'profile-photos/synthetic.webp'),
           ($2, $2, 'Synthetic Second User', NULL)`,
    [alice, bob],
  );
  await upgrade.query("INSERT INTO patient_profiles (user_id) VALUES ($1)", [
    alice,
  ]);
  await upgrade.query(
    "INSERT INTO public_patient_provisioning (user_pool_id, cognito_sub) VALUES ('synthetic-pool', $1)",
    [alice],
  );
  const before = await snapshot(upgrade, legacy.tables);
  checks.push(
    "0009 baseline, ledger prefix, 0010 privileges and synthetic fixtures verified",
  );

  await upgrade.query("BEGIN");
  try {
    for (const sql of migrations[9].sql) await upgrade.query(sql);
    await assert.rejects(upgrade.query("SELECT 1/0"), { code: "22012" });
  } finally {
    await upgrade.query("ROLLBACK");
  }
  await verifyCatalog(upgrade, 9);
  assert.deepEqual(await inspectHistory(upgrade, migrations), history);
  assert.deepEqual(await snapshot(upgrade, legacy.tables), before);
  checks.push(
    "Injected transaction failure preserved the 0009 catalog, ledger and rows",
  );

  await migrate(drizzle(upgrade), config);
  const upgraded = await inspectHistory(upgrade, migrations);
  assert.deepEqual(upgraded.applied.slice(0, 9), history.applied);
  assert.equal(upgraded.applied.length, 10);
  assert.equal(upgraded.pending.length, 0);
  assert.deepEqual(await snapshot(upgrade, legacy.tables), before);
  await migrate(drizzle(upgrade), config);
  assert.deepEqual(await inspectHistory(upgrade, migrations), upgraded);
  checks.push(
    "Drizzle applied exactly 0010, preserved all 16 existing tables' rows and supports a no-op rerun",
  );

  const catalog = await inspectCatalog(upgrade);
  const isPhoto = (name) =>
    ["profile_photo_state", "profile_photo_uploads"].includes(name);
  for (const name of ["tables", "constraints", "indexes", "triggers"]) {
    assert.deepEqual(
      catalog[name].filter((row) => !isPhoto(row.table ?? row.name)),
      legacy[name],
    );
  }
  assert.deepEqual(catalog.enums, legacy.enums);
  assert.deepEqual(catalog.provisioningColumns, legacy.provisioningColumns);
  assert.equal(catalog.tables.length, 18);
  assert.equal(catalog.photoColumns.length, 15);
  assert.ok(
    catalog.indexes.some(
      ({ name, valid, ready, definition }) =>
        name === "idx_profile_photo_upload_expiry" &&
        valid &&
        ready &&
        definition.endsWith("(status, expires_at)"),
    ),
  );

  await rejects(
    () => addUpload(upload, unknown, 1),
    "23503",
    "profile_photo_uploads_user_id_users_id_fk",
  );
  await rejects(
    () => addState(unknown, 1, "LEGACY"),
    "23503",
    "profile_photo_state_user_id_users_id_fk",
  );
  await rejects(
    () => addUpload(upload, alice, 0),
    "23514",
    "chk_photo_upload_generation",
  );
  await rejects(
    () => addState(alice, 0, "LEGACY"),
    "23514",
    "chk_photo_state_generation",
  );
  await rejects(
    () => addState(alice, 1, "RESIZED"),
    "23514",
    "chk_photo_state_mode",
  );
  await addUpload(upload, alice, 1);
  await rejects(
    () => addUpload(second, alice, 1),
    "23505",
    "profile_photo_upload_generation_unique",
  );
  await rejects(
    () => addState(bob, 1, "RESIZED", upload),
    "23503",
    "profile_photo_state_active_owner_fk",
  );
  await rejects(
    () => addState(alice, 1, "RESIZED", second),
    "23503",
    "profile_photo_state_active_owner_fk",
  );
  await rejects(
    () => addState(alice, 1, "CLEARED", upload),
    "23514",
    "chk_photo_state_mode",
  );
  await upgrade.query(
    "UPDATE profile_photo_uploads SET status = 'PROMOTED', source_etag = 'synthetic' WHERE id = $1",
    [upload],
  );
  await addState(alice, 1, "RESIZED", upload);
  await addUpload(second, bob, 1);
  await addState(bob, 1, "LEGACY");
  assert.deepEqual(await snapshot(upgrade, legacy.tables), before);
  checks.push(
    "Same-owner active upload accepted, same generation accepted for another owner, legacy rows retained",
  );

  await migrate(drizzle(fresh), config);
  assert.deepEqual(await inspectHistory(fresh, migrations), upgraded);
  assert.deepEqual(await inspectCatalog(fresh), catalog);
  checks.push(
    "Fresh install and upgrade produced identical catalogs and ledgers",
  );
  writeFileSync(
    join(output, "expected-catalog-0010.json"),
    `${JSON.stringify(catalog, null, 2)}\n`,
  );
  await verifyCatalog(upgrade, 10);
  await verifyCatalog(fresh, 10);
  checks.push("Both databases matched the checked-in 0010 baseline");
  writeFileSync(
    join(output, "verification.json"),
    `${JSON.stringify({ postgresVersion, journal: migrations.map(({ tag, hash }) => ({ tag, hash })), checks }, null, 2)}\n`,
  );
  console.log(`${checks.length} migration checks passed. ${output}`);
} finally {
  await Promise.allSettled([upgrade.end(), fresh.end()]);
}
