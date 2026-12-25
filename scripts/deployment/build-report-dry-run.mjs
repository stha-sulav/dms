import { mkdir, writeFile } from "node:fs/promises";
import { createRequire, isBuiltin } from "node:module";
import { dirname } from "node:path";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
// Use the esbuild version already installed and locked for tsx.
const { build } = createRequire(require.resolve("tsx/package.json"))("esbuild");
const root = fileURLToPath(new URL("../../", import.meta.url));

const result = await build({
  absWorkingDir: root,
  alias: {
    "server-only": require.resolve("next/dist/compiled/server-only/empty.js"),
  },
  bundle: true,
  entryPoints: ["scripts/deployment/verify-report-dry-run.ts"],
  format: "cjs",
  metafile: true,
  outfile: "artifacts/aws/report-dry-run/verify-report-dry-run.cjs",
  platform: "node",
  target: "node26",
  write: false,
});

for (const output of Object.values(result.metafile.outputs)) {
  for (const dependency of output.imports) {
    if (dependency.external && !isBuiltin(dependency.path)) {
      throw new Error(`Unexpected runtime dependency: ${dependency.path}`);
    }
  }
}

for (const output of result.outputFiles) {
  await mkdir(dirname(output.path), { recursive: true });
  await writeFile(output.path, output.contents);
}
