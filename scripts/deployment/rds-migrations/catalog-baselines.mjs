import { readFileSync } from "node:fs";
import { isDeepStrictEqual } from "node:util";
import { inspectCatalog } from "./catalog.mjs";
import { DeploymentError } from "./database.mjs";

export async function verifyCatalog(client, appliedCount) {
  const filename =
    appliedCount === 9 ? "expected-catalog.json" : "expected-catalog-0010.json";
  const expected = JSON.parse(
    readFileSync(new URL(filename, import.meta.url), "utf8"),
  );
  if (appliedCount === 9) expected.photoColumns = [];
  const actual = await inspectCatalog(client);
  const base = { ...actual };
  if (appliedCount === 11) {
    const {
      rows: [{ ready }],
    } = await client.query(`
      SELECT
        (SELECT count(*) = 14 FROM pg_attribute
          WHERE attrelid = to_regclass('public.notification_outbox')
            AND attnum > 0 AND NOT attisdropped)
        AND EXISTS (SELECT 1 FROM pg_attribute
          WHERE attrelid = 'public.users'::regclass
            AND attname = 'notification_onboarding_cutover'
            AND atttypid = 'timestamptz'::regtype AND NOT attisdropped AND NOT attnotnull)
        AND EXISTS (SELECT 1 FROM pg_attribute
          WHERE attrelid = 'public.notifications'::regclass AND attname = 'dismissed_at'
            AND atttypid = 'timestamptz'::regtype AND NOT attisdropped AND NOT attnotnull)
        AS ready
    `);
    const indexes = actual.indexes.filter(
      ({ table }) => table === "notification_outbox",
    );
    const rules = actual.constraints.filter(
      ({ table }) => table === "notification_outbox",
    );
    const ruleNames = [
      "chk_notification_event_dispatch",
      "chk_notification_event_source",
      "notification_outbox_assignment_fk",
      "notification_outbox_once_per_assignment",
      "notification_outbox_once_per_user",
      "notification_outbox_pkey",
      "notification_outbox_user_fk",
    ];
    if (
      !ready ||
      !isDeepStrictEqual(
        rules.map(({ name }) => name),
        ruleNames,
      ) ||
      rules.some(({ valid }) => !valid) ||
      indexes.length !== 4 ||
      indexes.some(({ ready, valid }) => !ready || !valid) ||
      !indexes.some(({ name }) => name === "idx_notification_outbox_due")
    )
      throw new DeploymentError(
        "The notification outbox does not match the 0011 baseline.",
      );
    base.tables = actual.tables.filter(
      ({ name }) => name !== "notification_outbox",
    );
    base.indexes = actual.indexes.filter(
      ({ table }) => table !== "notification_outbox",
    );
    base.constraints = actual.constraints.filter(
      ({ table }) => table !== "notification_outbox",
    );
  }
  const differences = [
    ...new Set([...Object.keys(actual), ...Object.keys(expected)]),
  ].filter((name) => !isDeepStrictEqual(base[name], expected[name]));
  if (differences.length) {
    throw new DeploymentError(
      `Catalog differs from the verified baseline: ${differences.join(", ")}.`,
    );
  }
  return actual;
}
