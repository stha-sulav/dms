import { inspectTables } from "./catalog.mjs";
import { verifyCatalog } from "./catalog-baselines.mjs";
import {
  checkIdentity,
  checkPrivileges,
  DeploymentError,
  fail,
  inspectHistory,
  loadMigrations,
  readOnly,
  withDatabase,
} from "./database.mjs";

const mode = process.argv[2];
try {
  if (mode !== "preflight" && mode !== "verify")
    throw new DeploymentError("Select preflight or verify.");
  const migrations = loadMigrations();
  await withDatabase((client) =>
    readOnly(client, async () => {
      const identity = await checkIdentity(client);
      const history = await inspectHistory(client, migrations);
      if (mode === "preflight") {
        const tables = await inspectTables(client);
        if (
          !history.applied.length &&
          tables.some(({ name }) => name !== "public_patient_provisioning")
        ) {
          throw new DeploymentError(
            "Application tables exist without a compatible Drizzle history.",
          );
        }
        await checkPrivileges(client, identity, history);
        if (history.applied.length >= 9) {
          await verifyCatalog(client, history.applied.length);
          console.log(
            "PASS preflight catalog matches the applied migration baseline.",
          );
        }
        console.log(
          `PASS preflight. ${identity.tls} with verified CA and hostname. Database and role match.`,
        );
        console.log(
          `Application tables: ${tables.length}. Compatible migration history: ${history.applied.length}/${migrations.length}.`,
        );
        console.log(
          `Pending (${history.pending.length}): ${history.pending.map(({ tag }) => tag).join(", ") || "none"}.`,
        );
        console.log(
          history.pending.length
            ? "Required migration privileges are present."
            : "No migration privileges are needed for a no-op.",
        );
        return;
      }

      if (history.pending.length)
        throw new DeploymentError(
          `${history.pending.length} registered migrations are pending.`,
        );
      const actual = await verifyCatalog(client, history.applied.length);

      const foreignKeys = actual.constraints.filter(
        ({ kind }) => kind === "f",
      ).length;
      console.log(
        `PASS verify. ${migrations.length} migrations, ${actual.tables.length} application tables including public_patient_provisioning, ${actual.enums.length} enums, ${foreignKeys} foreign keys, ${actual.indexes.length} indexes, ${actual.constraints.length} named constraints excluding NOT NULL, and ${actual.triggers.length} triggers.`,
      );
    }),
  );
} catch (error) {
  fail(mode === "preflight" ? "preflight" : "verify", error);
}
