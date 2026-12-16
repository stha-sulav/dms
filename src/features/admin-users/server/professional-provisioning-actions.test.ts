import assert from "node:assert/strict";
import { afterEach, beforeEach, type Mock, mock, test } from "node:test";
import { NotAuthorizedException } from "@aws-sdk/client-cognito-identity-provider";
import { startSession } from "@/features/auth/server/session";
import { epochSeconds } from "@/features/auth/server/session-cookies";
import {
  addToGroup,
  adminGetUser,
  applicationUser,
  config,
  cookieJar,
  createProfessional,
  getUser,
  initiate,
  issuer,
  listGroups,
  requestHeaders,
  signJwt,
} from "@/features/auth/server/session-test-setup.mjs";
import { getProfessionalCognito } from "./cognito-admin";
import {
  submitProfessionalCreation,
  submitProfessionalRecovery,
} from "./professional-provisioning-actions";
import {
  reserveProfessionalOperation,
  withProfessionalClaim,
} from "./professional-provisioning-repository";

const email = "professional@example.test";
const username = "canonical-username";
const actor = applicationUser.cognitoSub;
const requestState = { status: "idle" };
const uuid = "8bea3cb2-93a0-4748-a1ae-a0b8d3e28ac0";
let queryUsers: typeof import("@/features/auth/server/session-test-setup.mjs").queryUsers;
let audit: Mock<typeof console.info>;

beforeEach(async () => {
  ({ queryUsers } = await import(
    "@/features/auth/server/session-test-setup.mjs"
  ));
  audit = mock.method(console, "info", () => {});
  cookieJar.clear();
  requestHeaders.set("origin", "https://example.test");
  process.env.AUTH_SESSION_SECRET = "ab".repeat(32);
  process.env.COGNITO_USER_POOL_ID = config.userPoolId;
  process.env.COGNITO_CLIENT_ID = config.clientId;
  process.env.COGNITO_CLIENT_SECRET = config.clientSecret;
  process.env.AWS_REGION = "us-east-1";
  process.env.PROFESSIONAL_PROVISIONING_ENABLED = "true";
  for (const spy of [
    getUser,
    listGroups,
    adminGetUser,
    createProfessional,
    addToGroup,
    queryUsers,
  ]) {
    spy.mock.restore();
    spy.mock.resetCalls();
  }
});

afterEach(() => audit.mock.restore());

function form(role = "DOCTOR") {
  const data = new FormData();
  data.set("role", role);
  data.set("email", " Professional@Example.Test ");
  data.set("fullName", " Synthetic Professional ");
  return data;
}

function setGroups(role: string) {
  listGroups.mock.mockImplementation(async () => ({
    Groups: [{ GroupName: role }],
  }));
}

function setActorEnabled(enabled: boolean) {
  adminGetUser.mock.mockImplementation(async () => ({
    Username: username,
    Enabled: enabled,
    UserAttributes: [{ Name: "sub", Value: actor }],
  }));
}

async function signIn(role = "ADMIN") {
  const claims = { iss: issuer, sub: actor, exp: epochSeconds() + 300 };
  initiate.mock.mockImplementationOnce(async () => ({
    AuthenticationResult: {
      AccessToken: signJwt({
        ...claims,
        client_id: config.clientId,
        token_use: "access",
        username,
        scope: "aws.cognito.signin.user.admin",
        "cognito:groups": [role],
      }),
      IdToken: signJwt({
        ...claims,
        aud: config.clientId,
        token_use: "id",
        email,
        email_verified: true,
        name: "Synthetic Actor",
      }),
      RefreshToken: "synthetic-admin-refresh",
    },
  }));
  getUser.mock.mockImplementation(async () => ({
    Username: username,
    UserAttributes: [{ Name: "sub", Value: actor }],
  }));
  setGroups(role);
  setActorEnabled(true);
  assert.equal(
    (await startSession({ email, password: "Synthetic-Password123!" })).status,
    "authenticated",
  );
}

test("creation and recovery reject a missing request origin before provider access", async () => {
  requestHeaders.delete("origin");
  assert.equal(
    (await submitProfessionalCreation(requestState, form())).status,
    "denied",
  );
  assert.equal(
    (await submitProfessionalRecovery(requestState, form())).status,
    "denied",
  );
  assert.equal(getUser.mock.callCount(), 0);
});

test("an authenticated non-administrator cannot reserve a professional account", async () => {
  await signIn("DOCTOR");
  assert.equal(
    (await submitProfessionalCreation(requestState, form())).status,
    "denied",
  );
  assert.equal(queryUsers.mock.callCount(), 0);
});

for (const [name, change] of [
  [
    "disabled",
    () => {
      setActorEnabled(false);
    },
  ],
  [
    "stale group",
    () => {
      setGroups("DOCTOR");
    },
  ],
  [
    "revoked token",
    () => {
      getUser.mock.mockImplementation(async () => {
        throw new NotAuthorizedException({ $metadata: {}, message: "fixture" });
      });
    },
  ],
] as const) {
  test(`${name} administrator cannot reserve a professional account`, async () => {
    await signIn();
    change();
    assert.equal(
      (await submitProfessionalCreation(requestState, form())).status,
      "denied",
    );
    assert.equal(queryUsers.mock.callCount(), 0);
    assert.equal(createProfessional.mock.callCount(), 0);
  });
}

test("release gate blocks a current administrator on the server", async () => {
  await signIn();
  delete process.env.PROFESSIONAL_PROVISIONING_ENABLED;
  assert.equal(
    (await submitProfessionalCreation(requestState, form())).status,
    "disabled",
  );
  assert.equal(queryUsers.mock.callCount(), 0);
});

test("creation rejects invalid roles, email, duplicate keys and unexpected fields", async () => {
  await signIn();
  const invalid = [
    form("ADMIN"),
    form("PATIENT"),
    form("unrecognized"),
    form(),
    form(),
    form(),
    form(),
    form(),
  ];
  invalid[3]?.set("email", "malformed");
  invalid[4]?.set("email_verified", "true");
  invalid[5]?.set("requestedBy", actor);
  invalid[6]?.append("role", "NUTRITIONIST");
  invalid[7]?.set("custom:dms_provisioning_ref", uuid);
  for (const input of invalid)
    assert.equal(
      (await submitProfessionalCreation(requestState, input)).status,
      "error",
    );
  assert.equal(queryUsers.mock.callCount(), 0);
});

test("single-attempt Cognito commands use the normalized email for creation and invitations", async () => {
  const cognito = getProfessionalCognito();
  assert.ok(cognito);
  createProfessional.mock.mockImplementation(async () => ({
    User: { Username: username, Attributes: [{ Name: "sub", Value: actor }] },
  }));
  addToGroup.mock.mockImplementationOnce(async () => ({}));
  await cognito.create(email, "Synthetic Professional", uuid);
  await cognito.assign(username, "NUTRITIONIST");
  await cognito.invite(email);
  assert.deepEqual(
    createProfessional.mock.calls.map(
      ({ arguments: [command] }) => command.input,
    ),
    [
      {
        UserPoolId: config.userPoolId,
        Username: email,
        MessageAction: "SUPPRESS",
        UserAttributes: [
          { Name: "email", Value: email },
          { Name: "name", Value: "Synthetic Professional" },
          { Name: "custom:dms_provisioning_ref", Value: uuid },
        ],
      },
      {
        UserPoolId: config.userPoolId,
        Username: email,
        MessageAction: "RESEND",
        DesiredDeliveryMediums: ["EMAIL"],
      },
    ],
  );
  assert.deepEqual(addToGroup.mock.calls[0]?.arguments[0].input, {
    UserPoolId: config.userPoolId,
    Username: username,
    GroupName: "NUTRITIONIST",
  });
});

test("concurrent normalized reservations converge and conflicting intent cannot overwrite the reservation", async () => {
  await signIn();
  const created = new Date().toISOString();
  const base = [
    uuid,
    config.userPoolId,
    email,
    "DOCTOR",
    applicationUser.id,
    "Synthetic Professional",
    null,
    null,
    "RESERVED",
    null,
    null,
    null,
    null,
    null,
    null,
    null,
    created,
    created,
  ];
  let reserved = false;
  queryUsers.mock.mockImplementation(async ({ text }, params) => {
    if (text.startsWith("insert")) {
      assert.match(
        text,
        /on conflict \("user_pool_id","normalized_email"\) do nothing/i,
      );
      assert.ok(params.includes(email));
      if (reserved) return { rows: [] };
      reserved = true;
      return { rows: [base] };
    }
    assert.ok(params.includes(email));
    return { rows: [base] };
  });
  const intent = {
    userPoolId: config.userPoolId,
    normalizedEmail: email,
    requestedBy: applicationUser.id,
    requestedRole: "DOCTOR",
    requestedFullName: "Synthetic Professional",
  } as const;
  const reservations = await Promise.all([
    reserveProfessionalOperation(intent),
    reserveProfessionalOperation(intent),
  ]);
  assert.equal(
    reservations.filter((reservation) => reservation.created).length,
    1,
  );
  assert.ok(reservations.every(({ operation }) => operation.id === uuid));
  assert.deepEqual(
    await submitProfessionalCreation(requestState, form("NUTRITIONIST")),
    { status: "conflict", id: uuid },
  );
  assert.deepEqual(await submitProfessionalCreation(requestState, form()), {
    status: "duplicate",
    id: uuid,
  });
  assert.equal(createProfessional.mock.callCount(), 0);
});

test("an active durable claim blocks a concurrent operation runner", async () => {
  const now = new Date().toISOString();
  const row = [
    uuid,
    config.userPoolId,
    email,
    "DOCTOR",
    applicationUser.id,
    null,
    username,
    actor,
    "READY_TO_INVITE",
    null,
    null,
    null,
    uuid,
    now,
    null,
    null,
    now,
    now,
  ];
  let claimed = false;
  queryUsers.mock.mockImplementation(async ({ text }) => {
    if (!text.includes("returning")) return { rows: [] };
    assert.match(
      text,
      /"claim_id" is null.*"claim_expires_at" <= clock_timestamp\(\)/,
    );
    if (claimed) return { rows: [] };
    claimed = true;
    return { rows: [row] };
  });
  const complete = () => Promise.resolve("ran");
  const results = await Promise.all([
    withProfessionalClaim(config.userPoolId, uuid, complete),
    withProfessionalClaim(config.userPoolId, uuid, complete),
  ]);
  assert.deepEqual(results, ["ran", undefined]);
});
