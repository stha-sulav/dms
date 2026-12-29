import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { once } from "node:events";
import {
  copyFileSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  renameSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { createServer, request as httpRequest } from "node:http";
import { request as httpsRequest } from "node:https";
import { join } from "node:path";
import { checkServerIdentity } from "node:tls";

const publicIp = "32.194.100.19";
const runtime = "/run/dms-eb-https";
const lineage = `${runtime}/generation-synthetic`;
const fixtureIp = "192.0.2.1";
const installHttps = ["/usr/bin/python3", "-I", "-B", ".platform/aws-isolation/install", "install-https", "/host"];
const configure = "/etc/dms-eb-https/configure";
const protectedProxy = "/etc/dms-aws-isolation/proxy";
const nginxConfigPath = `${protectedProxy}/nginx.conf`;
const nginxPidPath = "/run/dms-nginx/nginx.pid";
const proxyBuffers = [
  "proxy_buffer_size 32k;",
  "proxy_buffers 8 32k;",
  "proxy_busy_buffers_size 64k;",
];
const loginCookies = Array.from(
  { length: 6 },
  (_, index) =>
    `fixture-${index}=${"x".repeat(3500)}; Path=/; Secure; HttpOnly; SameSite=Lax`,
);

assert.ok(
  process.platform === "linux" &&
    process.cwd() === "/host" &&
    process.getuid() === 0,
  "Run the HTTPS fixture in the Docker verification stage",
);

function run(command, ...args) {
  execFileSync(command, args, { stdio: "inherit" });
}

function nginx(...args) {
  run("nginx", "-c", nginxConfigPath, ...args);
}

function nginxWorkers() {
  const master = readFileSync(nginxPidPath, "utf8").trim();
  assert.match(master, /^[1-9][0-9]*$/);
  const workers = readdirSync("/proc").filter((pid) => {
    if (!/^[1-9][0-9]*$/.test(pid)) return false;
    try {
      const status = readFileSync(`/proc/${pid}/status`, "utf8");
      return status.match(/^PPid:[ \t]+(\d+)$/m)?.[1] === master;
    } catch (error) {
      if (error.code === "ENOENT" || error.code === "ESRCH") return false;
      throw error;
    }
  });
  assert.ok(workers.length > 0, "Expected the pre-reload Nginx worker PIDs");
  return workers;
}

async function waitForPreviousNginxWorkers(workers) {
  const deadline = Date.now() + 10_000;
  for (;;) {
    const remaining = workers.filter((pid) => statSync(`/proc/${pid}`, { throwIfNoEntry: false }));
    if (remaining.length === 0) return;
    assert.ok(Date.now() < deadline, `Pre-reload Nginx workers did not exit: ${remaining.join(", ")}`);
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
}

function verifyPlatformFiles(directory) {
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) {
      verifyPlatformFiles(path);
    } else {
      assert.ok(entry.isFile(), `Unexpected platform entry: ${path}`);
      const bytes = readFileSync(path);
      assert.ok(!bytes.includes(13), `Expected Linux line endings: ${path}`);
      if (bytes.subarray(0, 2).toString() === "#!") {
        assert.equal(
          statSync(path).mode & 0o777,
          0o600,
          `Expected protected staging file: ${path}`,
        );

        const shebang = bytes.toString("utf8").split("\n", 1)[0];

        if (shebang === "#!/bin/bash" || shebang === "#!/usr/bin/env bash") {
          run("bash", "-n", path);
        } else if (
          shebang === "#!/usr/bin/python3" ||
          shebang === "#!/usr/bin/env python3"
        ) {
          run(
            "/usr/bin/python3",
            "-I",
            "-B",
            "-c",
            "import sys; from pathlib import Path; compile(Path(sys.argv[1]).read_bytes(), sys.argv[1], 'exec')",
            path,
          );
        } else {
          assert.fail(`Unsupported script interpreter: ${path}: ${shebang}`);
        }
      }
    }
  }
}

function request(path, { tls = false, method = "GET" } = {}) {
  return new Promise((resolve, reject) => {
    const send = tls ? httpsRequest : httpRequest;
    const req = send(
      {
        hostname: "127.0.0.1",
        path,
        method,
        agent: false,
        port: tls ? 443 : 80,
        maxHeaderSize: 32 * 1024,
        ...(tls && {
          ca: readFileSync(`${lineage}/fullchain.pem`),
          checkServerIdentity: (_, cert) => checkServerIdentity(fixtureIp, cert),
        }),
        headers: {
          Host: "untrusted.invalid",
          Forwarded: "proto=http;host=untrusted.invalid",
          "X-Forwarded-For": "192.0.2.10",
          "X-Forwarded-Host": "untrusted.invalid",
          "X-Forwarded-Proto": tls ? "http" : "https",
          "X-Forwarded-Port": "9999",
          "X-Real-IP": "192.0.2.10",
          Cookie: "synthetic=fixture",
        },
      },
      async (response) => {
        try {
          const chunks = [];
          for await (const chunk of response) chunks.push(chunk);
          resolve({
            status: response.statusCode,
            location: response.headers.location,
            body: Buffer.concat(chunks).toString(),
            cookies: response.headers["set-cookie"],
          });
        } catch (error) {
          reject(error);
        }
      },
    );
    req.setTimeout(5000, () =>
      req.destroy(new Error("Nginx smoke request timed out")),
    );
    req.on("error", reject);
    req.end();
  });
}

verifyPlatformFiles(".platform");
assert.equal(
  readFileSync(".platform/nginx/conf.d/dms-proxy-buffers.conf", "utf8"),
  `${proxyBuffers.join("\n")}\n`,
);
run(...installHttps);
assert.equal(statSync("/etc/dms-eb-https/private").mode & 0o777, 0o700);
assert.equal(statSync(configure).uid, 0);
assert.match(
  execFileSync(
    "flock",
    ["/etc/dms-eb-https/configure.lock", "/etc/dms-eb-https/run"],
    {
      encoding: "utf8",
    },
  ),
  /already running/,
);
const renewalService = "/etc/systemd/system/dms-https-renew.service";
const strictVerify = ["--recursive-errors=no", "verify"];
run(
  "systemd-analyze",
  ...strictVerify,
  renewalService,
  "/etc/systemd/system/dms-https-renew.timer",
);
const invalidService = "/tmp/dms-invalid-renew.service";
writeFileSync(
  invalidService,
  readFileSync(renewalService, "utf8").replace("UMask=", "InvalidMask="),
);
assert.throws(
  () =>
    execFileSync("systemd-analyze", [...strictVerify, invalidService], {
      env: { ...process.env, LC_ALL: "C" },
      encoding: "utf8",
      stdio: "pipe",
    }),
  (error) =>
    error.status !== 0 && /Unknown key name 'InvalidMask'/.test(error.stderr),
  "systemd must reject an unknown directive even when the service can be loaded",
);
run("systemd-analyze", "calendar", "*-*-* 00/8:00:00 UTC");

// Install the actual host-owned config. An EB replacement of the default
// config must not affect which config DMS starts, tests, or reloads.
mkdirSync(protectedProxy, { recursive: true });
mkdirSync("/run/dms-nginx", { recursive: true });
mkdirSync("/etc/nginx", { recursive: true });
for (const name of [
  "nginx.conf", "conf.d/dms-https.conf", "conf.d/dms-proxy-buffers.conf",
  "conf.d/elasticbeanstalk/dms-http.conf",
]) {
  copyFileSync(`.platform/nginx/${name}`, join(protectedProxy, name.split("/").at(-1)));
}
writeFileSync(
  "/etc/nginx/nginx.conf",
  "events {}\nhttp { server { listen 80; location / { proxy_pass http://127.0.0.1:8080; } } }\n",
);

const upstream = createServer((req, res) => {
  if (req.method === "POST" && req.url === "/login") {
    res.setHeader("Set-Cookie", loginCookies);
  }
  res.end(JSON.stringify({ url: req.url, headers: req.headers }));
});
upstream.listen(8080, "127.0.0.1");
await once(upstream, "listening");

nginx("-t");
nginx();
try {
  assert.equal((await request("/login", { method: "POST" })).status, 503);
  assert.equal((await request("/.well-known/acme-challenge/obsolete")).status, 503);
  assert.equal((await request("/API/HEALTH")).status, 503);
  const health = await request("/api/health?probe=1");
  assert.equal(health.status, 200);
  assert.equal((await request("/api/health", { method: "POST" })).status, 405);
  assert.equal(JSON.parse(health.body).url, "/api/health?probe=1");
  assert.equal(JSON.parse(health.body).headers["x-forwarded-proto"], "http");
  assert.equal(JSON.parse(health.body).headers.cookie, undefined);

  mkdirSync(lineage, { recursive: true });
  run(
    "openssl",
    "req",
    "-x509",
    "-newkey",
    "rsa:2048",
    "-noenc",
    "-days",
    "1",
    "-subj",
    `/CN=${fixtureIp}`,
    "-addext",
    `subjectAltName=IP:${fixtureIp}`,
    "-keyout",
    `${lineage}/privkey.pem`,
    "-out",
    `${lineage}/fullchain.pem`,
  );
  await assert.rejects(request("/", { tls: true }), { code: "ECONNREFUSED" });
  run(...installHttps);
  run(...installHttps);
  copyFileSync(".platform/https/listener.conf", `${lineage}/listener.conf`);
  copyFileSync(".platform/https/redirect.inc", `${lineage}/redirect.inc`);
  symlinkSync("generation-synthetic", `${runtime}/active`);
  const fixtureConfigure = "/tmp/dms-fixture-configure";
  const stub = "/tmp/dms-fixture-systemctl";
  writeFileSync(
    stub,
    `#!/bin/bash\n[[ "$*" == "reload nginx.service" ]] && exec nginx -c "${nginxConfigPath}" -s reload\n`,
    { mode: 0o755 },
  );
  writeFileSync(fixtureConfigure, readFileSync(configure, "utf8").replace("/usr/bin/systemctl", stub), { mode: 0o755 });
  const previousWorkers = nginxWorkers();
  run(fixtureConfigure, "reload");
  const nginxConfig = execFileSync("nginx", ["-c", nginxConfigPath, "-T"], { encoding: "utf8" });
  const bufferDirectives = nginxConfig.match(
    /^[ \t]*proxy_(?:buffer_size|buffers|busy_buffers_size)[ \t]+[^;]+;/gm,
  );
  assert.deepEqual(
    bufferDirectives?.map((directive) => directive.trim()),
    proxyBuffers,
    "Each proxy buffer setting must appear once in the loaded configuration",
  );
  assert.match(nginxConfig, /^[ \t]*proxy_buffering[ \t]+off;/m);

  // New TLS workers can answer while the old workers still accept HTTP in fallback mode.
  await waitForPreviousNginxWorkers(previousWorkers);
  let secure;
  for (let attempt = 0; attempt < 50; attempt += 1) {
    try {
      secure = await request("/login?next=%2Fpatient", { tls: true });
      break;
    } catch (error) {
      if (error.code !== "ECONNREFUSED") throw error;
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
  }
  assert.equal(secure?.status, 200);
  const proxied = JSON.parse(secure.body);
  assert.equal(proxied.url, "/login?next=%2Fpatient");
  assert.equal(proxied.headers.host, publicIp);
  assert.equal(proxied.headers["x-forwarded-host"], publicIp);
  assert.equal(proxied.headers["x-forwarded-proto"], "https");
  assert.equal(proxied.headers["x-forwarded-port"], "443");
  assert.equal(proxied.headers["x-forwarded-for"], "127.0.0.1");
  assert.equal(proxied.headers["x-real-ip"], "127.0.0.1");
  assert.equal(proxied.headers.forwarded, undefined);
  // The synthetic Set-Cookie headers total over 20 KiB, below the 32 KiB buffer.
  const login = await request("/login", { tls: true, method: "POST" });
  assert.equal(login.status, 200);
  assert.deepEqual(login.cookies, loginCookies);
  const redirect = await request("//untrusted.invalid/login?next=%2Fpatient");
  assert.equal(redirect.status, 308);
  assert.equal(
    redirect.location,
    `https://${publicIp}//untrusted.invalid/login?next=%2Fpatient`,
  );
  assert.equal((await request("/.well-known/acme-challenge/obsolete")).status, 308);
  assert.equal((await request("/api/health")).status, 200);

  // A boot with no runtime activation must come up in HTTP fallback mode.
  renameSync(`${runtime}/active`, `${runtime}/before-reboot`);
  nginx("-t");
  nginx("-s", "quit");
  for (
    let attempt = 0;
    statSync(nginxPidPath, { throwIfNoEntry: false });
    attempt += 1
  ) {
    assert.ok(attempt < 50, "Nginx did not stop");
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  nginx();
  assert.equal((await request("/login")).status, 503);
  assert.equal((await request("/api/health")).status, 200);
} finally {
  upstream.close();
  if (statSync(nginxPidPath, { throwIfNoEntry: false }))
    nginx("-s", "quit");
}
console.log(
  "Elastic Beanstalk HTTPS, proxy buffers, HTTP fallback and certificate-check unit checks passed.",
);
