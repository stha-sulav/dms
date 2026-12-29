import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import {
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  writeFileSync,
} from "node:fs";
import { registerHooks } from "node:module";
import { isAbsolute, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { sql as statement } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import pg from "pg";
import { deliverEvent } from "../../aws/dms-in-app-notification-handler/index.mjs";
import { verifyCatalog } from "./rds-migrations/catalog-baselines.mjs";
import { inspectHistory, loadMigrations } from "./rds-migrations/database.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const artifacts = realpathSync(join(root, "artifacts"));
const data = realpathSync(process.argv[2]);
const withinArtifacts = relative(artifacts, data);
assert.ok(
  withinArtifacts &&
    !isAbsolute(withinArtifacts) &&
    !withinArtifacts.startsWith(".."),
);
const port = Number(process.argv[3]);
assert.ok(Number.isInteger(port) && port >= 49152 && port <= 65535);
const options = {
  host: "127.0.0.1",
  port,
  user: "dms_synthetic",
  database: "postgres",
  ssl: false,
  connectionTimeoutMillis: 3000,
  statement_timeout: 10000,
};
const main = new pg.Client(options);
const second = new pg.Client(options);
let pool;

function stageMigrations(output, count) {
  const source = join(root, "drizzle");
  const dest = join(output, String(count));
  mkdirSync(join(dest, "meta"), { recursive: true });
  const journal = JSON.parse(
    readFileSync(join(source, "meta/_journal.json"), "utf8"),
  );
  journal.entries = journal.entries.slice(0, count);
  for (const { tag } of journal.entries)
    copyFileSync(join(source, `${tag}.sql`), join(dest, `${tag}.sql`));
  writeFileSync(join(dest, "meta/_journal.json"), JSON.stringify(journal));
  return { migrationsFolder: dest };
}

try {
  await main.connect();
  const {
    rows: [target],
  } = await main.query(`
    SELECT current_user AS username, current_database() AS database,
      inet_server_addr()::text AS host, current_setting('data_directory') AS data,
      current_setting('server_version_num')::int AS version,
      (SELECT count(*)::int FROM pg_tables WHERE schemaname IN ('public', 'drizzle')) AS tables
  `);
  assert.deepEqual(
    [target.username, target.database, target.host, target.tables],
    ["dms_synthetic", "postgres", "127.0.0.1/32", 0],
  );
  assert.equal(realpathSync(target.data), data);
  assert.ok(target.version >= 180000 && target.version < 190000);
  const output = mkdtempSync(join(artifacts, "notification-sql-verification-"));
  const sql = drizzle(main);
  await migrate(sql, stageMigrations(output, 9));
  await main.query(
    readFileSync(
      join(
        root,
        "scripts/deployment/rds-migrations/notification-dismissal.sql",
      ),
      "utf8",
    ),
  );
  await migrate(sql, stageMigrations(output, 10));
  await verifyCatalog(main, 10);

  const [subject, firstAdmin, secondAdmin, outsider] = Array.from(
    { length: 4 },
    () => ({ id: randomUUID(), sub: randomUUID() }),
  );
  for (const { id, sub } of [subject, firstAdmin, secondAdmin, outsider])
    await main.query(
      "INSERT INTO users (id, cognito_sub, full_name) VALUES ($1,$2,'Synthetic User')",
      [id, sub],
    );
  const original = await main.query(
    `
    INSERT INTO notifications (user_id, type, title, message, status, sent_at, read_at,
      dismissed_at, deduplication_key)
    VALUES ($1, 'SYSTEM', 'Existing', 'Synthetic', 'SENT', now(), now(), now(), 'synthetic-old')
    RETURNING *
  `,
    [outsider.id],
  );
  const config = { migrationsFolder: join(root, "drizzle") };
  await migrate(sql, config);
  await verifyCatalog(main, 11);
  assert.equal(
    (await inspectHistory(main, loadMigrations(config))).applied.length,
    11,
  );
  assert.deepEqual(
    (await main.query("SELECT * FROM notifications")).rows,
    original.rows,
  );
  console.log(
    "PASS 0010 to 0011 ledger, catalog and existing notification preservation",
  );

  registerHooks({
    resolve(specifier, context, nextResolve) {
      return nextResolve(
        specifier === "server-only"
          ? "next/dist/compiled/server-only/empty.js"
          : specifier,
        context,
      );
    },
  });
  process.env.DATABASE_URL = `postgresql://dms_synthetic@127.0.0.1:${port}/postgres`;
  delete process.env.DMS_RDS_CA_FILE;
  process.env.DMS_NOTIFICATION_ASSIGNMENTS_ENABLED = "true";
  const { db, pool: appPool } = await import("../../src/db/index.ts");
  pool = appPool;
  const { dispatchOne } = await import(
    "../../src/features/notifications/server/notification-dispatcher.ts"
  );
  const { recordAssignmentNotification } = await import(
    "../../src/features/notifications/server/notification-capture.ts"
  );

  const {
    rows: [profile],
  } = await main.query(
    "INSERT INTO patient_profiles (user_id) VALUES ($1) RETURNING id",
    [subject.id],
  );
  const {
    rows: [assignment],
  } = await main.query(
    `
    INSERT INTO care_assignments (patient_id, provider_id, status, care_scope)
    VALUES ($1, $2, 'PENDING', 'MEDICAL') RETURNING id
  `,
    [profile.id, outsider.id],
  );
  await assert.rejects(
    db.transaction(async (tx) => {
      await tx.execute(
        statement`UPDATE care_assignments SET status = 'ACTIVE' WHERE id = ${assignment.id}`,
      );
      await recordAssignmentNotification(
        tx,
        { id: assignment.id, careScope: "MEDICAL" },
        "activated",
      );
      throw new Error("Synthetic transaction abort");
    }),
    /synthetic transaction abort/i,
  );
  assert.equal(
    (await main.query("SELECT id FROM notification_outbox")).rowCount,
    0,
  );
  assert.equal(
    (
      await main.query("SELECT status FROM care_assignments WHERE id = $1", [
        assignment.id,
      ])
    ).rows[0].status,
    "PENDING",
  );
  console.log("PASS transactional capture rollback");

  const {
    rows: [created],
  } = await main.query(
    `
    INSERT INTO notification_outbox (event_type, user_id, onboarding_role, onboarding_name)
    VALUES ('USER_FIRST_LOGIN', $1, 'PATIENT', 'Synthetic Patient') RETURNING id
  `,
    [subject.id],
  );
  const claimed = [];
  await Promise.all(
    Array.from({ length: 4 }, () =>
      dispatchOne(async (attempt) => {
        claimed.push(attempt);
        throw new Error("Simulated lost API response");
      }),
    ),
  );
  assert.equal(claimed.length, 1);
  assert.equal(claimed[0].eventId, created.id);
  const pending = async () =>
    (
      await main.query("SELECT * FROM notification_outbox WHERE id = $1", [
        created.id,
      ])
    ).rows[0];
  assert.equal((await pending()).last_failure, "publish-unconfirmed");
  assert.equal((await pending()).delivered_at, null);

  await main.query(`
    CREATE FUNCTION reject_synthetic_delivery() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN
      IF NEW.delivered_at IS NOT NULL AND OLD.delivered_at IS NULL
        AND current_setting('dms.synthetic_abort', true) = 'yes' THEN
        RAISE EXCEPTION 'Synthetic delivery abort';
      END IF;
      RETURN NEW;
    END; $$;
    CREATE TRIGGER reject_synthetic_delivery BEFORE UPDATE ON notification_outbox
      FOR EACH ROW EXECUTE FUNCTION reject_synthetic_delivery();
    CREATE ROLE dms_notification_test_handler NOLOGIN;
    GRANT USAGE ON SCHEMA public TO dms_notification_test_handler;
    GRANT SELECT (id, event_type, user_id, assignment_id, onboarding_role, onboarding_name,
      occurred_at, attempt_id, delivered_at, exhausted_at, published_at),
      UPDATE (delivered_at, published_at, last_failure)
      ON notification_outbox TO dms_notification_test_handler;
    GRANT SELECT (id, cognito_sub) ON users TO dms_notification_test_handler;
    GRANT SELECT (id, user_id) ON patient_profiles TO dms_notification_test_handler;
    GRANT SELECT (id, patient_id, provider_id, status, care_scope)
      ON care_assignments TO dms_notification_test_handler;
    GRANT INSERT (user_id, type, title, message, status, deduplication_key, scheduled_at,
      sent_at, created_at), SELECT (id, deduplication_key)
      ON notifications TO dms_notification_test_handler;
    SET dms.synthetic_abort = 'yes';
    SET ROLE dms_notification_test_handler;
  `);
  const admins = new Set([firstAdmin.sub, secondAdmin.sub]);
  const recipients = { admin: async (sub) => admins.has(sub) };
  await assert.rejects(
    deliverEvent(main, recipients, claimed[0]),
    /transaction failed/,
  );
  await main.query("RESET ROLE");
  assert.equal((await pending()).delivered_at, null);
  assert.equal((await main.query("SELECT id FROM notifications")).rowCount, 1);
  await main.query("SET dms.synthetic_abort = 'no'");
  await second.connect();
  await main.query("SET ROLE dms_notification_test_handler");
  await second.query("SET ROLE dms_notification_test_handler");
  const concurrent = await Promise.all([
    deliverEvent(main, recipients, claimed[0]),
    deliverEvent(second, recipients, claimed[0]),
  ]);
  await main.query("RESET ROLE");
  assert.deepEqual(concurrent.map(({ status }) => status).sort(), [
    "delivered",
    "ignored",
  ]);
  const inbox = await main.query(
    "SELECT user_id FROM notifications WHERE deduplication_key LIKE 'dms-app:%'",
  );
  assert.deepEqual(
    new Set(inbox.rows.map(({ user_id }) => user_id)),
    new Set([firstAdmin.id, secondAdmin.id]),
  );
  assert.equal(inbox.rowCount, 2);
  assert.ok((await pending()).delivered_at);
  console.log(
    "PASS single concurrent dispatch claim, lost API response, delivery rollback, duplicate delivery and recipient isolation",
  );

  const {
    rows: [retry],
  } = await main.query(
    `
    INSERT INTO notification_outbox (event_type, assignment_id)
    VALUES ('PATIENT_DOCTOR_ASSIGNED', $1) RETURNING id
  `,
    [assignment.id],
  );
  let publications = 0;
  for (let attempt = 1; attempt <= 8; attempt++) {
    await main.query(
      "UPDATE notification_outbox SET next_attempt_at = now() WHERE id = $1",
      [retry.id],
    );
    await dispatchOne(async () => {
      publications++;
    });
  }
  await main.query(
    "UPDATE notification_outbox SET next_attempt_at = now() WHERE id = $1",
    [retry.id],
  );
  await dispatchOne(async () => {
    publications++;
  });
  const {
    rows: [exhausted],
  } = await main.query("SELECT * FROM notification_outbox WHERE id = $1", [
    retry.id,
  ]);
  assert.equal(publications, 8);
  assert.equal(exhausted.attempts, 8);
  assert.ok(exhausted.exhausted_at);
  assert.equal(exhausted.delivered_at, null);
  console.log(
    "PASS eight real claims followed by retry exhaustion without false delivery",
  );
} finally {
  await pool?.end();
  await second.end();
  await main.end();
}
