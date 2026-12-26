import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { X509Certificate } from "node:crypto";
import {
  readdirSync,
  readFileSync,
  realpathSync,
} from "node:fs";
import { createRequire } from "node:module";
import { basename, dirname, join, resolve, sep } from "node:path";
import { after, before, test } from "node:test";
import { setTimeout } from "node:timers/promises";

const root = process.cwd();
const protectedRelease = process.argv[2] === "--protected";
const require = createRequire(join(root, "server.js"));
const caPath = "certificates/us-east-1-bundle.pem";
const port = protectedRelease ? "8080" : "5027";
const origin = `http://127.0.0.1:${port}`;
const proxyPath = join(root, ".platform/nginx/conf.d/dms-proxy-buffers.conf");
const runtimeConfig = join(root, ".ebextensions/dms-runtime.config");
const standardConfig = new Set([
  proxyPath,
  runtimeConfig,
  ...[
    "hooks/prebuild/10-dms-install-tls.sh",
    "confighooks/prebuild/10-dms-install-tls.sh",
    "nginx/conf.d/10-dms-tls.conf",
    "nginx/conf.d/elasticbeanstalk/10-dms-http.conf",
    "standard-https/install.py",
  ].map((name) => join(root, ".platform", name)),
]);
const protectedPaths = [
  "/patient/dashboard",
  "/doctor/dashboard",
  "/nutritionist/dashboard",
  "/admin/dashboard",
];
let child;

function* filesUnder(directory) {
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const path = join(directory, entry.name);
    assert.doesNotMatch(
      entry.name,
      /^(\.env(?:\..*)?|\.git|\.aws|\.npmrc|credentials|\.build-inputs|secret-payload\.json)$|\.(?:key|p12|pfx|dump|backup)$/i,
      `Unexpected file in ZIP: ${path}`,
    );
    if (/\.(?:pem|crt)$/i.test(entry.name)) assert.equal(path, join(root, caPath));
    if (entry.isDirectory()) yield* filesUnder(path);
    else if (entry.isSymbolicLink()) {
      assert.ok(realpathSync(path).startsWith(`${root}${sep}`), `Invalid bundle link: ${path}`);
    } else {
      assert.ok(entry.isFile(), `Unexpected file type: ${path}`);
      yield path;
    }
  }
}

function request(path, method = "GET") {
  return fetch(new URL(path, origin), {
    method,
    redirect: "manual",
    signal: AbortSignal.timeout(5000),
  });
}

test("ZIP contains the required root files and no build configuration values", () => {
  const expected = [
    ".next", "Procfile", "certificates", "node_modules", "package.json", "public", "server.js",
  ];
  if (!protectedRelease) {
    expected.push(".ebextensions", ".platform");
    const config = readFileSync(runtimeConfig, "utf8");
    assert.match(config, /^ {4}HOSTNAME: "127\.0\.0\.1"$/m);
    assert.match(config, /^ {4}PORT: "8080"$/m);
    assert.ok(config.includes(`DMS_RDS_CA_FILE: "${caPath}"`));
    assert.ok(readFileSync(proxyPath, "utf8").includes("proxy_buffer_size 32k;"));
    for (const path of standardConfig) {
      const source = readFileSync(path, "utf8");
      assert.doesNotMatch(source, /\r|-----BEGIN (?:[A-Z]+ )*PRIVATE KEY-----\n[A-Za-z0-9+/]{40}/);
    }
  }
  assert.deepEqual(readdirSync(root).sort(), expected.sort());
  assert.ok(readdirSync(".next/static").length > 0);
  assert.deepEqual(readdirSync("certificates"), [basename(caPath)]);
  for (const path of filesUnder(root)) {
    if (!protectedRelease && standardConfig.has(path)) continue;
    assert.doesNotMatch(path, /(?:[/\\](?:\.platform|\.ebextensions)[/\\]|\.whl$)/);
    if (/\.(?:cjs|mjs|js|json|html|rsc|txt|body|css|map)$/.test(path)) {
      const bytes = readFileSync(path);
      assert.ok(!bytes.includes("dms_build_only_marker"), `Build-only database value in ${path}`);
      assert.ok(!bytes.includes("127.0.0.1:5817"), `Build-only font URL in ${path}`);
      assert.doesNotMatch(bytes.toString(), /-----BEGIN (?:[A-Z]+ )*PRIVATE KEY-----\r?\n[A-Za-z0-9+/]{40}/, `Private key in ${path}`);
    }
  }
});

test("the RDS bundle contains readable CA certificates", () => {
  const pem = readFileSync(caPath, "utf8");
  const certificates = pem.match(/-----BEGIN CERTIFICATE-----[\s\S]+?-----END CERTIFICATE-----/g);
  assert.ok(certificates?.length);
  for (const certificate of certificates) assert.ok(new X509Certificate(certificate).ca);
});

test("Linux x64 Sharp and libvips resolve, link and encode a resized WebP", {
  skip: process.platform !== "linux" ? "Requires a Linux x64 runtime" : false,
}, async () => {
  assert.equal(process.platform, "linux");
  assert.equal(process.arch, "x64");
  assert.equal(process.version, "v26.14.0");
  // Sharp exposes its JavaScript loader as ./sharp.node. The addon is versioned.
  const manifest = require.resolve("@img/sharp-linux-x64/package");
  const { version } = require(manifest);
  const native = join(dirname(manifest), "lib", `sharp-linux-x64-${version}.node`);
  const libvips = [...filesUnder("node_modules/@img/sharp-libvips-linux-x64")]
    .filter((path) => /\.so(?:\.|$)/.test(basename(path)));
  assert.ok(libvips.length > 0, "Missing bundled libvips shared libraries");
  for (const path of [native, ...libvips]) {
    const elf = readFileSync(path).subarray(0, 20);
    assert.ok(elf.length === 20, `Truncated ELF header: ${path}`);
    assert.equal(elf.subarray(0, 4).toString("hex"), "7f454c46", `Expected ELF: ${path}`);
    assert.equal(elf[4], 2, `Expected a 64-bit ELF: ${path}`);
    assert.equal(elf[5], 1, `Expected a little-endian ELF: ${path}`);
    assert.equal(elf.readUInt16LE(18), 62, `Expected x86-64 ELF: ${path}`);
    const libraries = execFileSync("ldd", [path], { encoding: "utf8" });
    assert.doesNotMatch(libraries, /not found/i, `Missing shared dependency: ${path}\n${libraries}`);
  }

  const sharp = require("sharp");
  assert.ok(require.cache[realpathSync(native)]?.loaded, `Sharp did not load ${native}`);
  const image = await sharp({
    create: { width: 80, height: 40, channels: 3, background: "white" },
  }).png().toBuffer();
  const output = await sharp(image).resize(24, 12).webp().toBuffer();
  const { width, height, format } = await sharp(output).metadata();
  assert.deepEqual({ width, height, format }, { width: 24, height: 12, format: "webp" });
  console.log(`Sharp ${sharp.versions.sharp}, libvips ${sharp.versions.vips}, ${width}×${height} ${format}`);
});

before(async () => {
  const procfile = readFileSync("Procfile", "utf8");
  assert.equal(procfile, protectedRelease
    ? "web: /etc/dms-aws-isolation/start-web\n"
    : "web: node server.js\n");
  const args = protectedRelease ? ["server.js"] : procfile.trim().split(" ").slice(2);
  child = spawn(process.execPath, args, {
    cwd: root,
    env: {
      PATH: process.env.PATH,
      SystemRoot: process.env.SystemRoot,
      HOSTNAME: "127.0.0.1",
      DMS_RDS_CA_FILE: caPath,
      AWS_EC2_METADATA_DISABLED: "true",
      PORT: port,
      NODE_ENV: "production",
      NEXT_TELEMETRY_DISABLED: "1",
      DATABASE_URL: "postgresql://synthetic@127.0.0.1:1/runtime_smoke?sslmode=verify-full",
    },
    stdio: "inherit",
  });
  const deadline = Date.now() + 40_000;
  while (Date.now() < deadline && child.exitCode === null) {
    try {
      const response = await request("/api/health");
      await response.body?.cancel();
      return;
    } catch {
      await setTimeout(250);
    }
  }
  throw new Error(`Standalone server did not respond on PORT=${port}.`);
});

after(() => child?.kill());

test("health responds with uncached minimal JSON", async () => {
  const response = await request("/api/health");
  assert.equal(response.status, 200);
  assert.match(response.headers.get("cache-control") ?? "", /\bno-store\b/);
  assert.deepEqual(await response.json(), { status: "ok" });
  assert.equal((await request("/api/health", "HEAD")).status, 200);
  assert.equal((await request("/api/health", "POST")).status, 405);
});

test("home, login and registration serve HTML, scripts, CSS, images and fonts", async () => {
  let html = "";
  for (const path of ["/", "/login", "/register"]) {
    const response = await request(path);
    assert.equal(response.status, 200, path);
    assert.match(response.headers.get("content-type") ?? "", /^text\/html/);
    html += await response.text();
  }
  const css = html.match(/\/_next\/static\/[\w./%~-]+\.css\b/)?.[0];
  const javascript = html.match(/\/_next\/static\/[\w./%~-]+\.js\b/)?.[0];
  assert.ok(css && javascript);
  for (const [path, type] of [[css, /css/], [javascript, /javascript/], ["/hero-patient.jpg", /image\/jpeg/]]) {
    const response = await request(path);
    assert.equal(response.status, 200, path);
    assert.match(response.headers.get("content-type") ?? "", type);
    assert.ok((await response.arrayBuffer()).byteLength > 0);
  }
  const fontUrl = /\/_next\/static\/[\w./%~-]+\.woff2\b/;
  let font = html.match(fontUrl)?.[0];
  if (!font) {
    const stylesheets = new Set(html.match(/\/_next\/static\/[\w./%~-]+\.css\b/g));
    for (const path of stylesheets) {
      const stylesheet = await request(path);
      assert.equal(stylesheet.status, 200);
      font = (await stylesheet.text()).match(fontUrl)?.[0];
      if (font) break;
    }
  }
  assert.ok(font, "Expected a local Google Fonts asset");
  const response = await request(font);
  assert.equal(response.status, 200);
  assert.equal(Buffer.from(await response.arrayBuffer()).toString("ascii", 0, 4), "wOF2");
});

test("standard report route protects signed-out requests", async () => {
  for (const path of ["/patient/glucose", "/patient/reports"]) {
    const response = await request(path);
    if (response.status === 200) {
      assert.match(await response.text(), /(?:NEXT_REDIRECT;[^;]+;\/login;|;url=\/login[";])/i, path);
    } else {
      assert.ok([303, 307, 308].includes(response.status), path);
      assert.equal(new URL(response.headers.get("location"), origin).pathname, "/login");
      await response.body?.cancel();
    }
  }
  const download = await request("/api/reports/550e8400-e29b-81d4-a716-446655440004/download");
  assert.equal(download.status, 401);
  assert.match(download.headers.get("cache-control") ?? "", /\bno-store\b/);
  assert.equal(download.headers.get("location"), null);
  assert.deepEqual(await download.json(), { message: "Sign in to download your report." });
});

test("signed-out dashboards redirect and protected pages have no fully static records", async () => {
  for (const path of protectedPaths) {
    const response = await request(path);
    if (response.status === 200) {
      // A redirect after the PPR shell starts streaming is rendered in the document.
      assert.match(await response.text(), /(?:NEXT_REDIRECT;[^;]+;\/login;|;url=\/login[";])/i, path);
    } else {
      assert.ok([303, 307, 308].includes(response.status), path);
      assert.equal(new URL(response.headers.get("location"), origin).pathname, "/login");
      await response.body?.cancel();
    }
  }

  const { routes } = JSON.parse(readFileSync(resolve(".next/prerender-manifest.json"), "utf8"));
  for (const [path, route] of Object.entries(routes)) {
    if (/^\/(patient|doctor|nutritionist|admin|account|education|notifications)(\/|$)/.test(path)) {
      assert.equal(route.renderingMode, "PARTIALLY_STATIC", `Unexpected static protected route: ${path}`);
    }
  }
  assert.ok(!routes["/api/health"], "Health must run per request");
});
