import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const repo = fileURLToPath(new URL("../../", import.meta.url));
const template = "scripts/deployment/rds-migrations";
const journalPath = "drizzle/meta/_journal.json";
const support = [
  "migrate.mjs",
  "verify.mjs",
  "database.mjs",
  "catalog.mjs",
  "catalog-baselines.mjs",
  "expected-catalog.json",
  "expected-catalog-0010.json",
  "package.json",
  "package-lock.json",
  "README.md",
];

function assertPlainPath(relative, leafCheck, allowMissing = false) {
  const parts = relative.split("/");
  let path = repo;
  for (const [i, part] of parts.entries()) {
    path = join(path, part);
    const stat = lstatSync(path, { throwIfNoEntry: false });
    if (!stat && allowMissing) return;
    const isLeaf = i === parts.length - 1;
    if (
      !stat ||
      stat.isSymbolicLink() ||
      !(isLeaf && leafCheck === "file" ? stat.isFile() : stat.isDirectory())
    ) {
      throw new Error(`Expected a regular package path: ${relative}`);
    }
  }
}

assertPlainPath(journalPath, "file");
const journal = JSON.parse(readFileSync(join(repo, journalPath), "utf8"));
if (
  journal.dialect !== "postgresql" ||
  journal.entries?.length !== 11 ||
  journal.entries[8]?.tag !== "0009_public_patient_provisioning" ||
  journal.entries[9]?.tag !== "0010_profile_photo_uploads" ||
  journal.entries[10]?.tag !== "0011_notification_outbox" ||
  journal.entries.some(({ tag }) => !/^[0-9]{4}_[a-z0-9_]+$/.test(tag))
) {
  throw new Error(
    "Review the RDS catalog baseline before packaging a different migration journal.",
  );
}

const migrationFiles = [
  ...journal.entries.map(({ tag }) => `drizzle/${tag}.sql`),
  journalPath,
];
for (const file of [
  ...migrationFiles,
  ...support.map((file) => `${template}/${file}`),
]) {
  assertPlainPath(file, "file");
}

const archiveName = "dms-migrations.zip";
assertPlainPath("artifacts/aws", "directory", true);
mkdirSync(join(repo, "artifacts/aws"), { recursive: true });

const output = mkdtempSync(join(repo, "artifacts/aws/dms-migrations-0011-"));
const archive = join(output, archiveName);
// Windows and macOS ship a ZIP-capable bsdtar. Elsewhere, install bsdtar if tar is GNU tar.
const tar = process.platform === "linux" ? "bsdtar" : "tar";
execFileSync(tar, [
  "-a",
  "-cf",
  archive,
  "-C",
  repo,
  ...migrationFiles,
  "-C",
  join(repo, template),
  ...support,
]);

const packaged = execFileSync(tar, ["-tf", archive], { encoding: "utf8" })
  .trim()
  .split(/\r?\n/)
  .sort();
const expected = [...migrationFiles, ...support].sort();
if (JSON.stringify(packaged) !== JSON.stringify(expected)) {
  throw new Error("ZIP entries differ from the package allowlist.");
}

const bytes = readFileSync(archive);
const hash = createHash("sha256").update(bytes).digest("hex");
writeFileSync(`${archive}.sha256`, `${hash}  ${archiveName}\n`);
console.log(`${archive} (${bytes.length} bytes)`);
console.log(`SHA-256 ${hash}`);
