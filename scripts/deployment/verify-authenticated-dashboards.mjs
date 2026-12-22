import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { after, before, test } from "node:test";
import { setTimeout } from "node:timers/promises";
import {
  accounts,
  clientId,
  createCognitoFixture,
  diagnosticStages,
  poolId,
} from "./dashboard-smoke-fixtures.mjs";

const bundle = resolve(process.argv[2] ?? ".");
const port = process.argv[3] ?? "8080";
const origin = `http://127.0.0.1:${port}`;
const fixture = createCognitoFixture();
const proxyHeaders = {
  "x-forwarded-host": `127.0.0.1:${port}`,
  "x-forwarded-proto": "https",
};
const request = (path, options) =>
  fetch(new URL(path, origin), {
    redirect: "manual",
    signal: AbortSignal.timeout(20_000),
    ...options,
    headers: { ...proxyHeaders, ...options?.headers },
  });
let child;
let serverErrors = "";
const renderError =
  /blocking-prerender-current-time|unstable value (Date\.now\(\)|new Date\(\))|Could not read the current time/i;

function stagesSince(offset = 0) {
  return diagnosticStages.filter((stage) =>
    serverErrors.slice(offset).includes(`[dashboard-smoke] ${stage}\n`),
  ).join(", ") || "none";
}

before(async () => {
  fixture.server.listen(0, "127.0.0.1");
  await once(fixture.server, "listening");
  const endpoint = `http://127.0.0.1:${fixture.server.address().port}`;
  // Smithy can resolve profile defaults even with explicit credentials and an
  // endpoint. A numeric container UID may have no passwd entry or OS home.
  const home = resolve(bundle, ".next", `smoke-home-${randomUUID()}`);
  const caFile = resolve(bundle, "certificates/us-east-1-bundle.pem");
  const databaseUrl = "postgresql://synthetic@127.0.0.1:1/dashboard_smoke";
  const databaseEnv = existsSync(caFile)
    ? { DMS_RDS_CA_FILE: caFile, DATABASE_URL: `${databaseUrl}?sslmode=verify-full` }
    : { DATABASE_URL: databaseUrl };
  child = spawn(
    process.execPath,
    [
      "--import",
      new URL("./dashboard-smoke-fixtures.mjs", import.meta.url).href,
      "server.js",
    ],
    {
      cwd: bundle,
      env: {
        SystemRoot: process.env.SystemRoot,
        HOME: home,
        AWS_CONFIG_FILE: resolve(home, "config"),
        AWS_SHARED_CREDENTIALS_FILE: resolve(home, "credentials"),
        HOSTNAME: "127.0.0.1",
        PORT: port,
        NODE_ENV: "production",
        NEXT_TELEMETRY_DISABLED: "1",
        AWS_EC2_METADATA_DISABLED: "true",
        AWS_ACCESS_KEY_ID: "SYNTHETIC_ACCESS_KEY",
        AWS_SECRET_ACCESS_KEY: "synthetic-aws-key",
        AWS_REGION: "us-east-1",
        AWS_ENDPOINT_URL_COGNITO_IDENTITY_PROVIDER: endpoint,
        COGNITO_USER_POOL_ID: poolId,
        COGNITO_CLIENT_ID: clientId,
        COGNITO_CLIENT_SECRET: "synthetic-cognito-secret",
        AUTH_SESSION_SECRET: "ab".repeat(32),
        ...databaseEnv,
        DMS_DASHBOARD_SMOKE_ENDPOINT: endpoint,
      },
      stdio: ["ignore", "pipe", "pipe"],
    },
  );
  let loginStatus;
  child.stdout.resume();
  child.stderr.setEncoding("utf8").on("data", (chunk) => {
    serverErrors += chunk;
  });
  const deadline = Date.now() + 30_000;
  while (Date.now() < deadline && child.exitCode === null) {
    try {
      const response = await request("/login");
      loginStatus = response.status;
      await response.body?.cancel();
    } catch {
      // Wait for the local standalone server to listen.
    }
    if (loginStatus === 200) {
      assert.ok(stagesSince().includes("fixtures installed"), "Standalone test preload did not install the fixtures");
      return;
    }
    await setTimeout(100);
  }
  assert.fail(
    `Standalone login status: ${loginStatus}. Fixture stages: ${stagesSince()}. Child exit: ${child.exitCode}`,
  );
});

after(async () => {
  if (child?.exitCode === null) {
    const exited = once(child, "exit");
    child.kill();
    await exited;
  }
  fixture.server.closeAllConnections();
  fixture.server.close();
  assert.ok(!renderError.test(serverErrors), "Prerender read the wall clock.");
});

function assertLoginRedirect(response, body) {
  if (response.status === 200) {
    assert.match(body, /(?:NEXT_REDIRECT;[^;]+;\/login;|;url=\/login[";])/i);
  } else {
    assert.ok([303, 307, 308].includes(response.status));
    assert.equal(
      new URL(response.headers.get("location"), origin).pathname,
      "/login",
    );
  }
}

function decodeAttribute(value) {
  return value.replace(
    /&(?:amp|quot|#x27|lt|gt);/g,
    (entity) =>
      ({
        "&amp;": "&",
        "&quot;": '"',
        "&#x27;": "'",
        "&lt;": "<",
        "&gt;": ">",
      })[entity],
  );
}

async function signIn(account) {
  const loginPage = await request("/login");
  assert.equal(loginPage.status, 200);
  const html = await loginPage.text();
  const form = html.match(
    /<form\b[^>]*>(?:(?!<\/form>)[\s\S])*name="email"[\s\S]*?<\/form>/,
  )?.[0];
  assert.ok(form, "Expected the server-rendered login form");
  const data = new FormData();
  for (const [, name, value] of form.matchAll(
    /<input[^>]*name="(\$ACTION_[^"]+)"(?:[^>]*value="([^"]*)")?[^>]*>/g,
  )) {
    data.append(decodeAttribute(name), decodeAttribute(value ?? ""));
  }
  assert.ok([...data.keys()].some((name) => name.startsWith("$ACTION_REF_")));
  data.set("email", account.email);
  data.set("password", "Synthetic-password-1!");
  const callOffset = fixture.calls.length;
  const errorOffset = serverErrors.length;
  // Simulate the HTTPS Origin forwarded by the production reverse proxy.
  const response = await request("/login", {
    method: "POST",
    headers: { origin: `https://127.0.0.1:${port}` },
    body: data,
  });
  const result = await response.text();
  const failure = result.match(
    /Sign-in is temporarily unavailable|Sign-in failed|Reload the sign-in page|We could not sign you in|Your account is not set up/,
  );
  assert.equal(
    response.status,
    303,
    `Sign-in for ${account.role}: ${failure?.[0] ?? "no sign-in result"}. Cognito fixture calls: ${fixture.calls.slice(callOffset).join(", ") || "none"}. Child stages: ${stagesSince(errorOffset)}`,
  );
  const path = `/${account.username}/dashboard`;
  assert.equal(response.headers.get("location"), path);
  const cookies = response.headers.getSetCookie();
  assert.equal(cookies.length, 4);
  for (const cookie of cookies) {
    assert.ok(cookie.startsWith("__Host-dms-"));
    assert.ok(/; Secure\b/i.test(cookie) && /; HttpOnly\b/i.test(cookie));
  }
  const expiries = cookies.map((cookie) =>
    Date.parse(cookie.match(/; Expires=([^;]+)/i)?.[1] ?? ""),
  );
  const [access, id, refresh, metadata] = expiries;
  const now = Date.now();
  assert.ok(access > now && access <= now + 300_000 && id === access);
  assert.ok(refresh > now + 6 * 86_400_000 && refresh <= now + 7 * 86_400_000);
  assert.equal(metadata, refresh);
  return { path, cookies: cookies.map((cookie) => cookie.split(";")[0]) };
}

test("the production build contains a partial shell for every dashboard", () => {
  const { routes } = JSON.parse(
    readFileSync(resolve(bundle, ".next/prerender-manifest.json"), "utf8"),
  );
  for (const { username } of accounts) {
    const path = `/${username}/dashboard`;
    assert.equal(routes[path]?.renderingMode, "PARTIALLY_STATIC", path);
  }
});

const expectedContent = {
  ADMIN: /Active assignments<\/h3><\/div><p[^>]*>3<\/p>/,
  PATIENT: /Exercise minutes in the last 7 days[\s\S]*?>37<\/p>/,
  DOCTOR: /No eligible patients assigned/,
  NUTRITIONIST: /No eligible patients assigned/,
};

for (const account of accounts) {
  test(`${account.role} sign-in, dashboard, authorization, and runtime prefetch`, async () => {
    const { path, cookies } = await signIn(account);
    const headers = { cookie: cookies.join("; ") };

    const navigation = await request(path, { headers });
    assert.equal(navigation.status, 200);
    const html = await navigation.text();
    assert.match(html, new RegExp(`Welcome back, ${account.name}`));
    assert.match(html, new RegExp(`Account menu for ${account.name}`));
    assert.ok(
      expectedContent[account.role].test(html),
      "Expected dashboard data",
    );
    assert.ok(!/Assignments unavailable|couldn.t load this page/i.test(html));

    const callsBeforePrefetch = fixture.calls.length;
    // Next.js 16.5 sends value 3 for a runtime App Shell prefetch.
    const prefetch = await request(path, {
      headers: { ...headers, rsc: "1", "next-router-prefetch": "3" },
      redirect: "follow",
    });
    assert.equal(prefetch.status, 200);
    assert.match(
      prefetch.headers.get("content-type") ?? "",
      /text\/x-component/,
    );
    const prefetched = await prefetch.text();
    assert.ok(prefetched.includes("Checking your session"));
    assert.ok(
      !/Synthetic (ADMIN|PATIENT|DOCTOR|NUTRITIONIST)|NEXT_REDIRECT/.test(
        prefetched,
      ),
      "Prefetch included private output or a redirect",
    );
    assert.equal(
      fixture.calls.length,
      callsBeforePrefetch,
      "Prefetch ran Cognito I/O",
    );
    assert.ok(
      !renderError.test(serverErrors),
      "Authenticated prefetch read the wall clock.",
    );

    const wrongRole = account.role === "PATIENT" ? "admin" : "patient";
    const denied = await request(`/${wrongRole}/dashboard`, { headers });
    const deniedHtml = await denied.text();
    assert.match(deniedHtml, /Access denied/);
    assert.doesNotMatch(deniedHtml, /Welcome back/);

    const signedOut = await request(path);
    assertLoginRedirect(signedOut, await signedOut.text());
    if (account.role === "PATIENT") {
      const renewable = await request(path, {
        headers: {
          cookie: cookies
            .filter((cookie) => !cookie.startsWith("__Host-dms-access="))
            .join("; "),
        },
      });
      const renewableHtml = await renewable.text();
      assert.match(renewableHtml, /Restoring your session/);
      assert.doesNotMatch(renewableHtml, /Welcome back/);
    }
  });
}
