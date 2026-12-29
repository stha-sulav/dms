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
];
const protectedDeploymentFiles = [
  "Procfile.protected",
  "verify-eb-https.mjs",
  "test-eb-https-recovery.py",
  "test-eb-aws-isolation.py",
  "test-eb-aws-sdk.mjs",
  "eb-host-bootstrap.py",
  "test-eb-host-bootstrap.py",
];
const proxyBuffers = "nginx/conf.d/dms-proxy-buffers.conf";
const standardTlsFiles = [
  "hooks/prebuild/10-dms-install-tls.sh",
  "confighooks/prebuild/10-dms-install-tls.sh",
  "nginx/conf.d/10-dms-tls.conf",
  "nginx/conf.d/elasticbeanstalk/10-dms-http.conf",
  "standard-https/install.py",
];
const protectedPlatformFiles = [
  "aws-isolation/90-dms-aws-isolation.conf",
  "aws-isolation/activate",
  "aws-isolation/broker.py",
  "aws-isolation/dms-aws-credential-refresh.service",
  "aws-isolation/dms-aws-credential-refresh.timer",
  "aws-isolation/install",
  "aws-isolation/sdk-config",
  "aws-isolation/session-policy.json",
  "aws-isolation/start-web",
  "confighooks/predeploy/00-dms-aws-isolation.sh",
  "confighooks/postdeploy/10-dms-https-renewal.sh",
  "confighooks/prebuild/10-dms-https.sh",
  "hooks/prebuild/10-dms-https.sh",
  "hooks/predeploy/00-dms-aws-isolation.sh",
  "hooks/postdeploy/10-dms-https-renewal.sh",
  "https/configure",
  "https/dms-https-renew.service",
  "https/dms-https-renew.timer",
  "https/install",
  "https/lineage.py",
  "https/listener.conf",
  "https/recovery.py",
  "https/redirect.inc",
  "https/run",
  "nginx/90-dms-proxy.conf",
  "nginx/nginx.conf",
  "nginx/conf.d/dms-https.conf",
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

function prepareContext(context, protectedRelease) {
  mkdirSync(context);
  for (const name of rootFiles) copyFile(join(root, name), join(context, name));
  if (!protectedRelease) {
    const configDirectory = ".ebextensions";
    directory(join(root, configDirectory));
    mkdirSync(join(context, configDirectory));
    const config = join(configDirectory, "dms-runtime.config");
    copyFile(join(root, config), join(context, config));
  }
  copyTree(join(root, "src"), join(context, "src"), sourceExtensions);
  copyTree(join(root, "public"), join(context, "public"), publicExtensions);

  directory(join(root, "aws"));
  const task2Sources = [
    "task2-shared/assertions.mjs",
    "task2-shared/notification-events.mjs",
    "task2-shared/endpoint.mjs",
    "task2-shared/object-existence.mjs",
    "task2-shared/photo-image.mjs",
    "dms-report-read/index.mjs",
    "dms-report-request/patient-authorization.mjs",
    "report-job.mjs",
    "report-ownership.mjs",
  ];
  for (const relative of task2Sources) {
    const folder = dirname(relative);
    const name = basename(relative);
    const source = join(root, "aws", folder);
    const target = join(context, "aws", folder);
    directory(source);
    mkdirSync(target, { recursive: true });
    copyFile(join(source, name), join(target, name));
  }

  const scripts = join(root, "scripts");
  const deployment = join(scripts, "deployment");
  directory(scripts);
  directory(deployment);
  const target = join(context, "scripts", "deployment");
  mkdirSync(target, { recursive: true });
  const scriptsToCopy = protectedRelease ? [...deploymentFiles, ...protectedDeploymentFiles] : deploymentFiles;
  for (const name of scriptsToCopy) copyFile(join(deployment, name), join(target, name));

  const platformFiles = protectedRelease ? [proxyBuffers, ...protectedPlatformFiles] : [proxyBuffers];
  if (!protectedRelease) {
    for (const name of standardTlsFiles) {
      const relative = join("scripts", "deployment", "standard-https", ".platform", ...name.split("/"));
      const destination = join(context, relative);
      mkdirSync(dirname(destination), { recursive: true });
      copyFile(join(root, relative), destination);
    }
  }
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

async function publish(output, protectedRelease) {
  const releases = [];
  const expected = [["dms-app.zip", 500_000_000]];
  if (protectedRelease) expected.push(["dms-host-bootstrap.tar.gz", 64 * 1024 * 1024]);
  for (const [name, limit] of expected) {
    const file = join(output, name);
    const checksum = `${file}.sha256`;
    const { size } = regularFile(file);
    regularFile(checksum);
    const hash = createHash("sha256");
    for await (const chunk of createReadStream(file)) hash.update(chunk);
    const digest = hash.digest("hex");
    if (readFileSync(checksum, "utf8") !== `${digest}  ${name}\n` || size > limit) {
      throw new Error(`${name} failed the checksum or size check.`);
    }
    releases.push({ name, file, checksum, size, digest });
  }

  const artifacts = join(root, "artifacts");
  const aws = join(artifacts, "aws");
  directory(artifacts, true);
  directory(aws, true);
  const destination = mkdtempSync(join(aws, protectedRelease ? "dms-release-" : "dms-standard-"));
  for (const release of releases) {
    for (const file of [release.file, release.checksum]) {
      renameSync(file, join(destination, basename(file)));
    }
    console.log(`${join(destination, release.name)} (${release.size} bytes)\nSHA-256 ${release.digest}`);
  }
}

async function main() {
  const args = process.argv.slice(2);
  if (args.some((arg) => arg !== "--prepare-only" && arg !== "--protected") || new Set(args).size !== args.length) {
    throw new Error("Usage: npm run build:aws [-- [--prepare-only] [--protected]]");
  }
  const prepareOnly = args.includes("--prepare-only");
  const protectedRelease = args.includes("--protected");
  directory(root);
  const temp = mkdtempSync(join(root, ".dms-aws-build-"));
  let keep = false;
  try {
    const context = join(temp, "context");
    prepareContext(context, protectedRelease);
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
      "--target", protectedRelease ? "artifact-protected" : "artifact", "--output", `type=local,dest=${output}`,
      "--file", join(context, "Dockerfile.aws"), context,
    ], { cwd: context, stdio: "inherit" });
    await publish(output, protectedRelease);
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
