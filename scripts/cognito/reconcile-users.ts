import { readFile } from "node:fs/promises";
import { parseArgs } from "node:util";
import { applyPlan, boundarySchema, dryRun } from "./reconciliation";

async function main() {
  const { values } = parseArgs({
    options: {
      region: { type: "string" },
      pool: { type: "string" },
      account: { type: "string" },
      apply: { type: "boolean" },
      plan: { type: "string" },
      "owner-approve": { type: "string" },
      "approve-professional": { type: "string", multiple: true },
    },
  });
  const boundary = boundarySchema.parse({
    region: values.region,
    pool: values.pool,
    account: values.account,
  });
  if (
    boundary.region !== "us-east-1" ||
    boundary.pool !== "us-east-1_YqvbMAMv9"
  )
    throw new Error("Expected project AWS region and user pool are required.");
  const approved = /^[a-f0-9]{64}$/.test(values["owner-approve"] ?? "");
  if (
    values.apply
      ? !values.plan || !approved
      : values.plan || values["owner-approve"] || values["approve-professional"]
  ) {
    throw new Error(
      "Supply default dry-run or explicit apply, plan, and owner approval.",
    );
  }
  const { pool } = await import("../../src/db");
  try {
    const { createSource } = await import("./reconciliation-source");
    const source = await createSource(boundary);
    if (values.apply && values.plan && values["owner-approve"]) {
      const raw = (await readFile(values.plan, "utf8")).replace(/^\uFEFF/, "");
      const results = await applyPlan(source, boundary, raw, {
        digest: values["owner-approve"],
        professional: new Set(values["approve-professional"]),
      });
      console.log(JSON.stringify({ results }, null, 2));
      if (
        results.some(
          ({ status }) => status !== "applied" && status !== "already-done",
        )
      )
        process.exitCode = 1;
    } else {
      const plan = await dryRun(source, boundary);
      console.log(JSON.stringify(plan, null, 2));
      if (plan.summary.awsFailures) process.exitCode = 1;
    }
  } finally {
    await pool.end();
  }
}

main().catch(() => {
  console.error(
    "Reconciliation stopped. Check arguments, owner approval, AWS boundary and permissions, and PostgreSQL availability.",
  );
  process.exitCode = 1;
});
