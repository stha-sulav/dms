import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { defaultProvider } from "@aws-sdk/credential-provider-node";

function fixture(t) {
  const directory = mkdtempSync(join(process.cwd(), ".dms-sdk-test-"));
  const config = join(directory, "config");
  const empty = join(directory, "empty");
  const output = join(directory, "synthetic-session.json");
  const helper = join(directory, "fixture.cjs");
  writeFileSync(empty, "");
  writeFileSync(
    helper,
    `const fs = require('node:fs');
try {
  const raw = fs.readFileSync(${JSON.stringify(output)}, 'utf8');
  const value = JSON.parse(raw);
  if (Date.parse(value.Expiration) <= Date.now()) process.exit(1);
  process.stdout.write(raw);
} catch { process.exitCode = 1; }
`,
  );
  writeFileSync(
    config,
    `[profile dms-web]\ncredential_process = "${process.execPath}" "${helper}"\n`,
  );
  const settings = {
    AWS_PROFILE: "dms-web",
    AWS_DEFAULT_PROFILE: undefined,
    AWS_CONFIG_FILE: config,
    AWS_SHARED_CREDENTIALS_FILE: empty,
    AWS_EC2_METADATA_DISABLED: "true",
    AWS_EC2_METADATA_SERVICE_ENDPOINT: "http://127.0.0.1:1",
    AWS_ACCESS_KEY_ID: undefined,
    AWS_SECRET_ACCESS_KEY: undefined,
    AWS_SESSION_TOKEN: undefined,
    AWS_ROLE_ARN: undefined,
    AWS_WEB_IDENTITY_TOKEN_FILE: undefined,
    AWS_CONTAINER_CREDENTIALS_FULL_URI: undefined,
    AWS_CONTAINER_CREDENTIALS_RELATIVE_URI: undefined,
  };
  for (const [key, value] of Object.entries(settings)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  t.after(() => rmSync(directory, { force: true, recursive: true }));

  return {
    write(value) {
      writeFileSync(output, value);
    },
    session(key, expires) {
      return JSON.stringify({
        Version: 1,
        AccessKeyId: key,
        SecretAccessKey: "synthetic-secret-only",
        SessionToken: "synthetic-session-only",
        Expiration: new Date(expires).toISOString(),
      });
    },
  };
}

test("installed AWS SDK default provider automatically rereads credential_process before expiration", async (t) => {
  const source = fixture(t);
  const now = Date.now();
  t.mock.timers.enable({ apis: ["Date"], now });
  const expires = now + 360_000;
  source.write(source.session("SYNTHETIC-FIRST", expires));
  const provider = defaultProvider();
  const initial = await provider();
  assert.equal(initial.accessKeyId, "SYNTHETIC-FIRST");
  assert.equal(initial.expiration.getTime(), expires);

  source.write(source.session("SYNTHETIC-SECOND", now + 3_600_000));
  assert.equal((await provider()).accessKeyId, "SYNTHETIC-FIRST");
  t.mock.timers.setTime(now + 120_000);
  // This SDK version refreshes asynchronously while the previous session is valid.
  let current;
  for (let attempt = 0; attempt < 100; attempt++) {
    current = await provider();
    if (current.accessKeyId === "SYNTHETIC-SECOND") break;
    await delay(25);
  }
  assert.equal(current?.accessKeyId, "SYNTHETIC-SECOND");
});

test("missing, malformed, and expired process credentials fail with the isolated default chain", async (t) => {
  const source = fixture(t);
  for (const value of [
    null,
    "{bad json",
    source.session("SYNTHETIC-EXPIRED", Date.now() - 60_000),
  ]) {
    if (value !== null) source.write(value);
    await assert.rejects(defaultProvider()(), {
      name: "CredentialsProviderError",
      message: /Could not load credentials/,
    });
  }
});

test("a warm provider rejects an expired session and recovers without restarting", async (t) => {
  const source = fixture(t);
  const now = Date.now();
  const expiration = now + 360_000;
  t.mock.timers.enable({ apis: ["Date"], now });
  const provider = defaultProvider();
  source.write(source.session("SYNTHETIC-FIRST", expiration));
  assert.equal((await provider()).accessKeyId, "SYNTHETIC-FIRST");

  source.write(source.session("SYNTHETIC-EXPIRED", now - 60_000));
  t.mock.timers.setTime(expiration - 60_000);
  assert.equal((await provider()).accessKeyId, "SYNTHETIC-FIRST");
  t.mock.timers.setTime(expiration + 1);
  await assert.rejects(provider(), {
    name: "CredentialsProviderError",
    message: /Could not load credentials/,
  });

  source.write(source.session("SYNTHETIC-RECOVERED", now + 3_600_000));
  assert.equal((await provider()).accessKeyId, "SYNTHETIC-RECOVERED");
});
