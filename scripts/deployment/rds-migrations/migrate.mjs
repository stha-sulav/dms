import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { inspectTables } from "./catalog.mjs";
import { verifyCatalog } from "./catalog-baselines.mjs";
import {
  checkIdentity,
  checkPrivileges,
  DeploymentError,
  fail,
  inspectHistory,
  loadMigrations,
  migrationConfig,
  readOnly,
  withDatabase,
} from "./database.mjs";

try {
  const migrations = loadMigrations();
  await withDatabase(async (client) => {
    await checkIdentity(client);
    // The session keeps this lock through Drizzle's own transaction. Closing it releases the lock.
    const {
      rows: [{ locked }],
    } = await client.query(
      "SELECT pg_try_advisory_lock(1112558925, 1) AS locked",
    );
    if (!locked)
      throw new DeploymentError("Another DMS migration is already running.");

    const history = await readOnly(client, async () => {
      const identity = await checkIdentity(client);
      const ledger = await inspectHistory(client, migrations);
      const tables = await inspectTables(client);
      if (
        !ledger.applied.length &&
        tables.some(({ name }) => name !== "public_patient_provisioning")
      ) {
        throw new DeploymentError(
          "Application tables exist without a compatible Drizzle history.",
        );
      }
      await checkPrivileges(client, identity, ledger);
      if (ledger.applied.length >= 9) {
        await verifyCatalog(client, ledger.applied.length);
      }
      return ledger;
    });

    if (history.pending.length) {
      await migrate(drizzle(client), migrationConfig);
      await readOnly(client, async () => {
        const after = await inspectHistory(client, migrations);
        if (after.pending.length) {
          throw new DeploymentError(
            "Drizzle reported success with migrations still pending.",
          );
        }
        await verifyCatalog(client, after.applied.length);
      });
    }
    console.log(
      `PASS migrate. Applied ${history.pending.length} migration(s). ${migrations.length} registered migrations recorded.`,
    );
  });
} catch (error) {
  fail("migrate", error);
}
