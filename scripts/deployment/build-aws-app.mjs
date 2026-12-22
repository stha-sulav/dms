import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  copyFileSync,
  createReadStream,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmdirSync,
  rmSync,
} from "node:fs";
import { basename, dirname, extname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../../", import.meta.url));
const rootFiles = [
  ".dockerignore",
  "Dockerfile.aws",
  "Procfile",
  "biome.json",
  "next.config.ts",
  "package-lock.json",
  "package.json",
  "tsconfig.json",
];
const deploymentFiles = [
  "aws-build-inputs.mjs",
  "build-aws-app.mjs",
  "dashboard-smoke-fixtures.mjs",
  "verify-authenticated-dashboards.mjs",
  "verify-aws-app.mjs",
  "verify-eb-https.mjs",
];
const platformFiles = [
  "confighooks/prebuild/10-dms-https.sh",
  "hooks/prebuild/10-dms-https.sh",
  "hooks/postdeploy/10-dms-https-renewal.sh",
  "https/configure",
  "https/dms-https-renew.service",
  "https/dms-https-renew.timer",
  "https/install",
  "https/listener.conf",
  "https/redirect.inc",
  "nginx/conf.d/dms-https.conf",
  "nginx/conf.d/dms-proxy-buffers.conf",
  "nginx/conf.d/elasticbeanstalk/dms-http.conf",
];
const sourceExtensions = new Set([".ts", ".tsx", ".mjs", ".css", ".ico"]);
const publicExtensions = new Set([".svg", ".jpg", ".png", ".webp", ".ico", ".woff2"]);
const excludedName = /^(\.|node_modules$|artifacts$|pgdata$|(?:postgres|database)[_-]data$|logs?$|tmp$|temp$|coverage$|credentials(?:\.|$)|id_(?:rsa|ed25519)(?:\.|$))/i;

function regularFile(path, allowMissing = false) {
  const info = lstatSync(path, { throwIfNoEntry: !allowMissing });
  if (!info && allowMissing) return;
  if (!info?.isFile() || info.nlink !== 1) {
    throw new Error(`Expected a regular, unlinked file: ${path}`);
  }
  return info;
}

function directory(path, create = false) {
  const info = lstatSync(path, { throwIfNoEntry: !create });
  if (!info && create) mkdirSync(path);
  else if (!info?.isDirectory() || info.isSymbolicLink()) {
    throw new Error(`Expected a real directory: ${path}`);
  }
}

function copyFile(source, target) {
  regularFile(source);
  copyFileSync(source, target);
}

function copyTree(source, target, extensions) {
  directory(source);
  mkdirSync(target);
  for (const entry of readdirSync(source, { withFileTypes: true })) {
    if (excludedName.test(entry.name)) continue;
    const from = join(source, entry.name);
    const to = join(target, entry.name);
    if (entry.isDirectory()) copyTree(from, to, extensions);
    else if (extensions.has(extname(entry.name).toLowerCase())) copyFile(from, to);
  }
}

function prepareContext(context) {
  mkdirSync(context);
  for (const name of rootFiles) copyFile(join(root, name), join(context, name));
  copyTree(join(root, "src"), join(context, "src"), sourceExtensions);
  copyTree(join(root, "public"), join(context, "public"), publicExtensions);

  const scripts = join(root, "scripts");
  const deployment = join(scripts, "deployment");
  directory(scripts);
  directory(deployment);
  const target = join(context, "scripts", "deployment");
  mkdirSync(target, { recursive: true });
  for (const name of deploymentFiles) copyFile(join(deployment, name), join(target, name));

  for (const name of platformFiles) {
    const segments = [".platform", ...name.split("/")];
    const filename = segments.pop();
    let source = root;
    let destination = context;
    for (const segment of segments) {
      source = join(source, segment);
      destination = join(destination, segment);
      directory(source);
      directory(destination, true);
    }
    copyFile(join(source, filename), join(destination, filename));
  }
}

function dockerCli(context) {
  const candidates = ["docker"];
  if (process.platform === "win32") {
    candidates.push("C:\\Program Files\\Docker\\Docker\\resources\\bin\\docker.exe");
  }
  for (const candidate of candidates) {
    try {
      execFileSync(candidate, ["--version"], { cwd: context, stdio: "ignore" });
      return candidate;
    } catch (error) {
      if (error.code !== "ENOENT") throw error;
    }
  }
  throw new Error("Docker CLI was not found. Start Docker Desktop and check its installation or PATH.");
}

async function publish(output) {
  const name = "dms-app.zip";
  const zip = join(output, name);
  const checksum = `${zip}.sha256`;
  const { size } = regularFile(zip);
  regularFile(checksum);
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(zip)) hash.update(chunk);
  const digest = hash.digest("hex");
  if (readFileSync(checksum, "utf8") !== `${digest}  ${name}\n` || size > 500_000_000) {
    throw new Error("Exported ZIP failed the checksum or size check.");
  }

  const artifacts = join(root, "artifacts");
  const destination = join(artifacts, "aws");
  directory(artifacts, true);
  directory(destination, true);
  const lock = join(destination, ".dms-app-publish-lock");
  mkdirSync(lock);
  try {
    for (const file of [zip, checksum]) regularFile(join(destination, basename(file)), true);
    for (const file of [zip, checksum]) renameSync(file, join(destination, basename(file)));
  } finally {
    rmdirSync(lock);
  }
  console.log(`${join(destination, name)} (${size} bytes)\nSHA-256 ${digest}`);
}

async function main() {
  const args = process.argv.slice(2);
  if (args.length && (args.length !== 1 || args[0] !== "--prepare-only")) {
    throw new Error("Usage: npm run build:aws [-- --prepare-only]");
  }
  const prepareOnly = args.length === 1;
  directory(root);
  const temp = mkdtempSync(join(root, ".dms-aws-build-"));
  let keep = false;
  try {
    const context = join(temp, "context");
    prepareContext(context);
    if (prepareOnly) {
      keep = true;
      console.log(context);
      return;
    }

    const docker = dockerCli(context);
    const output = join(temp, "output");
    mkdirSync(output);
    execFileSync(docker, [
      "buildx", "build", "--platform", "linux/amd64", "--progress", "plain",
      "--target", "artifact", "--output", `type=local,dest=${output}`,
      "--file", join(context, "Dockerfile.aws"), context,
    ], { cwd: context, stdio: "inherit" });
    await publish(output);
  } finally {
    // The path comes from mkdtemp under the project, and the build context never includes it.
    if (!keep && dirname(temp) === dirname(join(root, "child")) && basename(temp).startsWith(".dms-aws-build-")) {
      directory(temp);
      rmSync(temp, { recursive: true, force: true });
    }
  }
}

try {
  await main();
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
