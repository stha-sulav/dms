import assert from "node:assert/strict";
import { generateKeyPairSync, randomUUID, sign } from "node:crypto";
import { channel } from "node:diagnostics_channel";
import { createServer, request as httpRequest } from "node:http";
import https from "node:https";

export const poolId = "us-east-1_SyntheticPool";
export const clientId = "syntheticclient";
export const issuer = `https://cognito-idp.us-east-1.amazonaws.com/${poolId}`;
export const diagnosticStages = [
  "invalid smoke home",
  "invalid session signing configuration",
  "invalid synthetic Cognito configuration",
  "invalid synthetic PostgreSQL configuration",
  "fixtures installed",
  "Cognito HTTP request",
  "JWKS interception",
  "unexpected JWKS destination",
  "PostgreSQL fixture query",
  "unexpected PostgreSQL query",
];

const cognitoOperations = new Set([
  "InitiateAuth", "GetUser", "AdminListGroupsForUser", "AdminGetUser",
]);

function stage(value) {
  process.stderr.write(`[dashboard-smoke] ${value}\n`);
}

function requireFixtureConfig(valid, failureStage) {
  if (!valid) {
    stage(failureStage);
    throw new Error(failureStage);
  }
}
export const accounts = ["ADMIN", "PATIENT", "DOCTOR", "NUTRITIONIST"].map(
  (role, index) => ({
    role,
    username: role.toLowerCase(),
    email: `${role.toLowerCase()}@example.test`,
    subject: `00000000-0000-4000-8000-00000000000${index + 1}`,
    id: `00000000-0000-4000-8000-00000000001${index + 1}`,
    name: `Synthetic ${role}`,
  }),
);

export function createCognitoFixture() {
  const { publicKey, privateKey } = generateKeyPairSync("rsa", {
    modulusLength: 2048,
  });
  const kid = "dashboard-smoke";
  const jwk = { ...publicKey.export({ format: "jwk" }), kid, alg: "RS256" };
  const accessTokens = new Map();
  const calls = [];

  function token(claims) {
    const encode = (value) =>
      Buffer.from(JSON.stringify(value)).toString("base64url");
    const content = `${encode({ alg: "RS256", kid })}.${encode(claims)}`;
    return `${content}.${sign("RSA-SHA256", Buffer.from(content), privateKey).toString("base64url")}`;
  }

  const server = createServer(async (req, res) => {
    res.setHeader("content-type", "application/x-amz-json-1.1");
    if (req.url === `/${poolId}/.well-known/jwks.json`) {
      calls.push("JWKS");
      res.end(JSON.stringify({ keys: [jwk] }));
      return;
    }

    const operation = req.headers["x-amz-target"]?.split(".").at(-1);
    calls.push(cognitoOperations.has(operation) ? operation : "unexpected operation");
    try {
      const chunks = [];
      for await (const chunk of req) chunks.push(chunk);
      const body = JSON.parse(Buffer.concat(chunks).toString());
      const account =
        accounts.find(
          ({ username, email }) =>
            body.Username === username ||
            body.AuthParameters?.USERNAME === email,
        ) ?? accessTokens.get(body.AccessToken);
      assert.ok(account, "Expected a synthetic account");
      const attributes = [
        { Name: "sub", Value: account.subject },
        { Name: "email_verified", Value: "true" },
      ];
      let result;
      switch (operation) {
        case "InitiateAuth": {
          assert.equal(body.AuthFlow, "USER_PASSWORD_AUTH");
          assert.equal(body.ClientId, clientId);
          assert.equal(body.AuthParameters.PASSWORD, "Synthetic-password-1!");
          const common = {
            iss: issuer,
            sub: account.subject,
            exp: Math.floor(Date.now() / 1000) + 300,
            jti: randomUUID(),
          };
          const access = token({
            ...common,
            token_use: "access",
            client_id: clientId,
            username: account.username,
            "cognito:groups": [account.role],
            scope: "aws.cognito.signin.user.admin",
          });
          accessTokens.set(access, account);
          result = {
            AuthenticationResult: {
              AccessToken: access,
              IdToken: token({
                ...common,
                token_use: "id",
                aud: clientId,
                email: account.email,
                email_verified: true,
                name: account.name,
              }),
              RefreshToken: `synthetic-refresh-${account.username}`,
            },
          };
          break;
        }
        case "GetUser":
          result = { Username: account.username, UserAttributes: attributes };
          break;
        case "AdminListGroupsForUser":
          result = { Groups: [{ GroupName: account.role }] };
          break;
        case "AdminGetUser":
          result = {
            Username: account.username,
            Enabled: true,
            UserAttributes: attributes,
          };
          break;
        default:
          throw new Error("Unexpected Cognito operation");
      }
      res.end(JSON.stringify(result));
    } catch {
      res.writeHead(400).end('{"__type":"InvalidParameterException"}');
    }
  });
  return { server, calls };
}

const endpoint = process.env.DMS_DASHBOARD_SMOKE_ENDPOINT;
if (endpoint) {
  requireFixtureConfig(
    process.env.HOME && process.env.AWS_CONFIG_FILE && process.env.AWS_SHARED_CREDENTIALS_FILE,
    "invalid smoke home",
  );
  requireFixtureConfig(
    /^[a-f0-9]{64}$/i.test(process.env.AUTH_SESSION_SECRET ?? ""),
    "invalid session signing configuration",
  );
  requireFixtureConfig(
    /^http:\/\/127\.0\.0\.1:\d+$/.test(endpoint) &&
      process.env.AWS_ENDPOINT_URL_COGNITO_IDENTITY_PROVIDER === endpoint &&
      process.env.AWS_REGION === "us-east-1" &&
      process.env.COGNITO_USER_POOL_ID === poolId &&
      process.env.COGNITO_CLIENT_ID === clientId &&
      Boolean(process.env.COGNITO_CLIENT_SECRET),
    "invalid synthetic Cognito configuration",
  );
  requireFixtureConfig(
    process.env.DATABASE_URL === ("postgresql://synthetic@127.0.0.1:1/dashboard_smoke" +
      (process.env.DMS_RDS_CA_FILE ? "?sslmode=verify-full" : "")),
    "invalid synthetic PostgreSQL configuration",
  );
  const { host: fixtureHost } = new URL(endpoint);
  channel("http.client.request.start").subscribe(({ request }) => {
    if (request.method === "POST" && request.getHeader("host") === fixtureHost) {
      stage("Cognito HTTP request");
    }
  });

  // Preserve real JWT signature and claim verification using the fixture JWKS.
  https.request = (url, options, callback) => {
    requireFixtureConfig(
      String(url) === `${issuer}/.well-known/jwks.json`,
      "unexpected JWKS destination",
    );
    stage("JWKS interception");
    return httpRequest(
      new URL(`/${poolId}/.well-known/jwks.json`, endpoint),
      { method: options.method },
      callback,
    );
  };

  const pgPool = {
    async query(query, values = []) {
      stage("PostgreSQL fixture query");
      const sql = typeof query === "string" ? query : query.text;
      if (/^select .* from "users" where "users"\."cognito_sub"/.test(sql)) {
        const account = accounts.find(({ subject }) => subject === values[0]);
        assert.ok(account, "Expected a synthetic PostgreSQL profile");
        return {
          rows: [[account.id, account.subject, account.name, "UTC", null]],
        };
      }
      if (/^select sum\(.* from "exercise_logs"/.test(sql)) {
        const [userId, start, end] = values;
        assert.equal(
          userId,
          accounts.find(({ role }) => role === "PATIENT").id,
        );
        assert.equal(
          Date.parse(end) - Date.parse(start),
          7 * 24 * 60 * 60 * 1000,
        );
        assert.ok(Math.abs(Date.now() - Date.parse(end)) < 30_000);
        return { rows: [["37"]] };
      }
      if (/^select .* from "prescriptions"/.test(sql)) return { rows: [[2]] };
      if (/^select .* from "patient_profiles"/.test(sql))
        return { rows: [[false]] };
      if (/^select .* from "care_assignments" group by/.test(sql))
        return { rows: [["ACTIVE", 3]] };
      if (
        /\bfrom "(notifications|glucose_readings|medication_logs)"/.test(sql) ||
        sql.includes('"active_assignments"') ||
        /^(begin|commit|rollback)\b/.test(sql) ||
        sql.startsWith('insert into "patient_profiles"')
      )
        return { rows: [] };

      stage("unexpected PostgreSQL query");
      throw new Error("Unexpected dashboard fixture query");
    },
    async connect() {
      return { query: this.query, release() {} };
    },
  };
  globalThis.pgPool = pgPool;
  stage("fixtures installed");
}
