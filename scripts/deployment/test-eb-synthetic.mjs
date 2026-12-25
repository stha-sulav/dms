import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { test } from "node:test";

function probe(source, overrides = {}) {
  return spawnSync(
    process.execPath,
    [
      "--import",
      new URL("./eb-synthetic.mjs", import.meta.url).href,
      "--input-type=module",
      "--eval",
      source,
    ],
    {
      encoding: "utf8",
      env: {
        SystemRoot: process.env.SystemRoot,
        DMS_SYNTHETIC_DEPLOYMENT: "1",
        AWS_EC2_METADATA_SERVICE_ENDPOINT: "http://127.0.0.1:1",
        ...overrides,
      },
    },
  );
}

test("explicit synthetic opt-in is required before the server can start", () => {
  const result = probe("console.log('server started')", {
    DMS_SYNTHETIC_DEPLOYMENT: "0",
  });
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /requires DMS_SYNTHETIC_DEPLOYMENT=1/);
  assert.equal(result.stdout, "");
});

test("EB uses its port or the platform default and binds only to loopback", () => {
  const source =
    "console.log(process.env.PORT, process.env.HOSTNAME, process.env.DMS_RDS_CA_FILE)";
  assert.equal(
    probe(source).stdout.trim(),
    "5000 127.0.0.1 certificates/us-east-1-bundle.pem",
  );
  assert.equal(
    probe(source, { PORT: "8080", HOSTNAME: "0.0.0.0" }).stdout.trim(),
    "8080 127.0.0.1 certificates/us-east-1-bundle.pem",
  );
  assert.match(probe(source, { PORT: "65536" }).stderr, /valid TCP port/);
});

test("installed SDK finds no credentials through the blocked default providers", () => {
  const result = probe(
    `
    import assert from 'node:assert/strict';
    import {defaultProvider} from '@aws-sdk/credential-provider-node';
    assert.equal(process.env.AWS_EC2_METADATA_DISABLED, 'true');
    assert.equal(process.env.AWS_CONFIG_FILE, process.platform === 'win32' ? 'NUL' : '/dev/null');
    assert.equal(process.env.AWS_SHARED_CREDENTIALS_FILE, process.env.AWS_CONFIG_FILE);
    for (const key of ['AWS_PROFILE', 'AWS_ROLE_ARN', 'AWS_WEB_IDENTITY_TOKEN_FILE',
      'AWS_CONTAINER_CREDENTIALS_FULL_URI', 'AWS_CONTAINER_CREDENTIALS_RELATIVE_URI']) {
      assert.equal(process.env[key], undefined);
    }
    await assert.rejects(defaultProvider()(), { name: 'CredentialsProviderError' });
  `,
    {
      AWS_EC2_METADATA_DISABLED: "false",
      AWS_PROFILE: "synthetic-profile",
      AWS_CONFIG_FILE: "synthetic-config",
      AWS_SHARED_CREDENTIALS_FILE: "synthetic-credentials",
      AWS_ROLE_ARN: "synthetic-role",
      AWS_WEB_IDENTITY_TOKEN_FILE: "synthetic-token-file",
      AWS_CONTAINER_CREDENTIALS_FULL_URI: "http://127.0.0.1:1",
      AWS_CONTAINER_CREDENTIALS_RELATIVE_URI: "/synthetic",
    },
  );
  assert.equal(result.status, 0, result.stderr);
});

test("complete temporary credentials work and a partial session blocks startup", () => {
  const result = probe(
    `
    import assert from 'node:assert/strict';
    import {defaultProvider} from '@aws-sdk/credential-provider-node';
    const credentials = await defaultProvider()();
    assert.equal(credentials.accessKeyId, 'SYNTHETIC');
    assert.equal(credentials.sessionToken, 'synthetic-session');
  `,
    {
      AWS_ACCESS_KEY_ID: "SYNTHETIC",
      AWS_SECRET_ACCESS_KEY: "synthetic-secret",
      AWS_SESSION_TOKEN: "synthetic-session",
    },
  );
  assert.equal(result.status, 0, result.stderr);
  assert.match(
    probe("", { AWS_ACCESS_KEY_ID: "SYNTHETIC" }).stderr,
    /complete temporary AWS session/,
  );
});
