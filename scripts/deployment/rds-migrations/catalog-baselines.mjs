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
  const differences = [
    ...new Set([...Object.keys(actual), ...Object.keys(expected)]),
  ].filter((name) => !isDeepStrictEqual(actual[name], expected[name]));
  if (differences.length) {
    throw new DeploymentError(
      `Catalog differs from the verified baseline: ${differences.join(", ")}.`,
    );
  }
  return actual;
}
