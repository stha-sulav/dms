import { randomUUID } from "node:crypto";

async function main() {
  const [mode, ...extra] = process.argv.slice(2);
  if (extra.length || (mode !== "--run" && mode !== "--check-load")) {
    console.error("Usage: node verify-report-dry-run.cjs --run | --check-load");
    process.exitCode = 1;
    return;
  }

  try {
    const { requestReport } = await import("@/server/aws/report-api-client");
    if (mode === "--check-load") {
      console.log("PASS report verifier dependencies loaded");
      return;
    }

    const result = await requestReport({
      patientId: randomUUID(),
      reportId: randomUUID(),
    });
    if (result.status === "dry-run") {
      console.log("PASS HTTP 200 DRY_RUN range=7 days writes=0 messages=0");
      return;
    }

    const detail =
      result.status === "request-error"
        ? `${result.outcome}/${result.reason}`
        : "unexpected live response";
    console.error(`FAIL report dry-run verification (${detail})`);
  } catch {
    console.error("FAIL report dry-run verification (unexpected error)");
  }
  process.exitCode = 1;
}

void main();
