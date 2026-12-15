import assert from "node:assert/strict";
import { Readable } from "node:stream";
import { test } from "node:test";
import { CognitoIdentityProviderClient } from "@aws-sdk/client-cognito-identity-provider";
import { listCognitoGroups } from "../../src/features/auth/server/cognito-groups";
import { readAwsBoundary } from "./aws-boundary";
import {
  type Account,
  applyPlan,
  type Boundary,
  digest,
  dryRun,
  type Identity,
  type ListedIdentity,
  type ReconciliationSource,
} from "./reconciliation";
import { listPoolIdentities } from "./reconciliation-source";

const boundary: Boundary = {
  account: "123456789012",
  region: "us-east-1",
  pool: "us-east-1_Synthetic",
};
const sameDay = 1_000_000;

function subject(index: number) {
  return `4b664c64-9a7e-4aaa-9248-${String(index).padStart(12, "0")}`;
}

function account(index = 1, fields: Partial<Account> = {}): Account {
  return {
    id: subject(index + 100),
    sub: subject(index),
    role: "PATIENT",
    status: "ACTIVE",
    ...fields,
  };
}

function identity(index = 1, fields: Partial<Identity> = {}): Identity {
  return {
    sub: subject(index),
    username: `canonical-private-${index}`,
    enabled: true,
    confirmation: "CONFIRMED",
    groups: [],
    ...fields,
  };
}

function mockSource(accounts = [account()], identities = [identity()]) {
  const writes: { username: string; action: string }[] = [];
  const reads: string[] = [];
  const listing: ListedIdentity[] = identities.map(
    ({ username, sub, confirmation }) => ({ username, sub, confirmation }),
  );
  const source: ReconciliationSource = {
    async boundary() {
      return boundary;
    },
    async accounts() {
      return accounts;
    },
    async account(id) {
      return accounts.find((entry) => entry.id === id);
    },
    async identities() {
      return listing;
    },
    async identity(username) {
      reads.push(username);
      const user = identities.find((entry) => entry.username === username);
      return user && { ...user, groups: [...user.groups] };
    },
    async disable(username) {
      writes.push({ username, action: "disable" });
      const user = identities.find((entry) => entry.username === username);
      if (user) user.enabled = false;
    },
    async grant(username, role) {
      writes.push({ username, action: role });
      identities
        .find((entry) => entry.username === username)
        ?.groups.push(role);
    },
  };
  return { source, writes, reads, listing, accounts, identities };
}

async function reviewedPlan(source: ReconciliationSource) {
  const plan = await dryRun(source, boundary, sameDay);
  const text = JSON.stringify(plan);
  const approval = { digest: digest(text), professional: new Set<string>() };
  return { plan, text, approval };
}

test("dry-run joins stable subjects using canonical usernames and emits a private summary without writes", async () => {
  const fixture = mockSource(
    [
      account(1),
      account(2, { role: "DOCTOR" }),
      account(3, { role: "NUTRITIONIST" }),
      account(4, { role: "ADMIN" }),
      account(5),
      account(6),
      account(7),
      account(8),
      account(9, { status: "INACTIVE" }),
      account(10, { status: "SUSPENDED" }),
      account(11, { status: "SUSPENDED" }),
      account(12),
      account(13, { role: "unexpected-private" }),
      account(14, { status: null }),
      account(15, { sub: null }),
      account(17),
    ],
    [
      identity(1, { groups: ["custom-private"] }),
      identity(2),
      identity(3),
      identity(4),
      identity(5, { groups: ["PATIENT", "custom-private"] }),
      identity(6, { groups: ["DOCTOR"] }),
      identity(7, { groups: ["PATIENT", "ADMIN"] }),
      identity(9),
      identity(10),
      identity(11, { enabled: false }),
      identity(12, { enabled: false }),
      identity(13),
      identity(14),
      identity(16, { confirmation: "UNCONFIRMED" }),
      identity(17, { confirmation: "UNCONFIRMED" }),
    ],
  );
  const { plan, text } = await reviewedPlan(fixture.source);
  assert.deepEqual(fixture.writes, []);
  assert.ok(fixture.reads.includes("canonical-private-1"));
  assert.deepEqual(plan.summary, {
    postgresAccounts: 16,
    cognitoIdentities: 15,
    matched: 14,
    alreadyReconciled: 1,
    pendingPatient: 1,
    pendingDoctor: 1,
    pendingNutritionist: 1,
    adminReview: 1,
    disablements: 2,
    conflictingRoles: 1,
    multipleGroups: 1,
    missingCognito: 1,
    cognitoOnly: 1,
    unconfirmed: 2,
    unsupportedRoleOrStatus: 2,
    unresolved: 4,
    activeButDisabled: 1,
    awsFailures: 0,
    totalProposedChanges: 5,
  });
  assert.deepEqual(
    plan.changes.map(({ action }) => action),
    ["PATIENT", "DOCTOR", "NUTRITIONIST", "disable", "disable"],
  );
  assert.doesNotMatch(
    text,
    /canonical-private|custom-private|unexpected-private|4b664c64/,
  );
});

test("duplicate, missing, malformed and changed subjects cannot be reconciled", async () => {
  const fixture = mockSource(
    [account(1), account(2), account(3), account(4)],
    [identity(1), identity(2), identity(3), identity(4)],
  );
  fixture.listing.push({ sub: subject(1), username: "duplicate-subject" });
  fixture.listing.push({ sub: "invalid", username: "malformed-subject" });
  fixture.listing.push({ sub: subject(5), username: identity(2).username });
  fixture.listing[2] = { username: identity(3).username };
  fixture.identities[3].sub = subject(99);
  const { plan } = await reviewedPlan(fixture.source);
  assert.equal(plan.summary.matched, 0);
  assert.equal(plan.summary.missingCognito, 1);
  assert.equal(plan.summary.unresolved, 10);
  assert.deepEqual(plan.changes, []);
});

test("apply requires approval tied to the exact plan and AWS boundary", async () => {
  const { source, writes } = mockSource();
  const { text, approval } = await reviewedPlan(source);
  await assert.rejects(
    applyPlan(source, boundary, text, undefined, sameDay),
    /owner approval/,
  );
  await assert.rejects(
    applyPlan(source, boundary, `${text} `, approval, sameDay),
    /owner approval/,
  );
  await assert.rejects(
    applyPlan(
      source,
      { ...boundary, pool: "us-east-1_Wrong" },
      text,
      approval,
      sameDay,
    ),
    /different boundary/,
  );
  source.boundary = async () => ({ ...boundary, account: "222222222222" });
  await assert.rejects(
    applyPlan(source, boundary, text, approval, sameDay),
    /boundary mismatch/,
  );
  assert.deepEqual(writes, []);
});

test("professional group grants need individual approval and ADMIN stays manual", async () => {
  const { source, writes } = mockSource(
    [account(1, { role: "DOCTOR" }), account(2, { role: "ADMIN" })],
    [identity(1), identity(2)],
  );
  const { plan, text, approval } = await reviewedPlan(source);
  assert.equal(plan.summary.adminReview, 1);
  await assert.rejects(
    applyPlan(source, boundary, text, approval, sameDay),
    /approval by reference/,
  );
  assert.deepEqual(writes, []);
  approval.professional.add(plan.changes[0].ref);
  const results = await applyPlan(source, boundary, text, approval, sameDay);
  assert.deepEqual(
    results.map(({ status }) => status),
    ["applied"],
  );
  assert.deepEqual(writes, [
    { username: identity(1).username, action: "DOCTOR" },
  ]);
});

test("apply disables restricted identities first and can replay verified changes", async () => {
  const { source, writes, identities } = mockSource(
    [
      account(1),
      account(2, { status: "INACTIVE" }),
      account(3, { status: "SUSPENDED" }),
      account(4),
    ],
    [identity(1), identity(2), identity(3), identity(4, { enabled: false })],
  );
  const { text, approval } = await reviewedPlan(source);
  const apply = () => applyPlan(source, boundary, text, approval, sameDay);
  assert.deepEqual(
    (await apply()).map(({ status }) => status),
    ["applied", "applied", "applied"],
  );
  assert.deepEqual(
    writes.map(({ action }) => action),
    ["disable", "disable", "PATIENT"],
  );
  assert.equal(identities[3].enabled, false);
  assert.deepEqual(
    (await apply()).map(({ status }) => status),
    ["already-done", "already-done", "already-done"],
  );
  assert.equal(writes.length, 3);
});

for (const [name, change] of [
  [
    "legacy status",
    (fixture: ReturnType<typeof mockSource>) => {
      fixture.accounts[0].status = "INACTIVE";
    },
  ],
  [
    "recognized groups",
    (fixture: ReturnType<typeof mockSource>) => {
      fixture.identities[0].groups.push("ADMIN");
    },
  ],
  [
    "unrelated groups",
    (fixture: ReturnType<typeof mockSource>) => {
      fixture.identities[0].groups.push("other");
    },
  ],
  [
    "confirmation",
    (fixture: ReturnType<typeof mockSource>) => {
      fixture.identities[0].confirmation = "UNCONFIRMED";
    },
  ],
  [
    "enabled state",
    (fixture: ReturnType<typeof mockSource>) => {
      fixture.identities[0].enabled = false;
    },
  ],
] as const) {
  test(`apply rejects stale ${name} without writes`, async () => {
    const fixture = mockSource();
    const { text, approval } = await reviewedPlan(fixture.source);
    change(fixture);
    const results = await applyPlan(
      fixture.source,
      boundary,
      text,
      approval,
      sameDay,
    );
    assert.equal(results[0]?.status, "stale");
    assert.deepEqual(fixture.writes, []);
  });
}

test("apply expires old plans and blocks writes after the first ambiguous operation", async () => {
  const fixture = mockSource(
    [account(1), account(2), account(3)],
    [identity(1), identity(2), identity(3)],
  );
  const { text, approval } = await reviewedPlan(fixture.source);
  await assert.rejects(
    applyPlan(fixture.source, boundary, text, approval, sameDay + 86_400_001),
    /expired/,
  );
  const grant = fixture.source.grant;
  fixture.source.grant = async (username, role) => {
    if (username === identity(2).username)
      throw new Error("synthetic throttled private payload");
    await grant(username, role);
  };
  const results = await applyPlan(
    fixture.source,
    boundary,
    text,
    approval,
    sameDay,
  );
  assert.deepEqual(
    results.map(({ status }) => status),
    ["applied", "write-unverified", "blocked-after-failure"],
  );
  assert.doesNotMatch(JSON.stringify(results), /private|payload/);
  assert.equal(fixture.writes.length, 1);
});

test("a committed write with an interrupted response is verified and later changes pause", async () => {
  const fixture = mockSource(
    [account(1), account(2)],
    [identity(1), identity(2)],
  );
  const { text, approval } = await reviewedPlan(fixture.source);
  const grant = fixture.source.grant;
  fixture.source.grant = async (...args) => {
    await grant(...args);
    throw new Error("interrupted response");
  };
  const results = await applyPlan(
    fixture.source,
    boundary,
    text,
    approval,
    sameDay,
  );
  assert.deepEqual(
    results.map(({ status }) => status),
    ["applied-after-interruption", "blocked-after-failure"],
  );
});

test("reports AWS inventory errors safely and rejects incomplete plans", async () => {
  const fixture = mockSource();
  fixture.source.identities = async () => {
    throw new Error("private inventory error");
  };
  const { plan, text, approval } = await reviewedPlan(fixture.source);
  assert.equal(plan.summary.awsFailures, 1);
  assert.doesNotMatch(text, /private/);
  await assert.rejects(
    applyPlan(fixture.source, boundary, text, approval, sameDay),
    /incomplete/,
  );
  assert.deepEqual(fixture.writes, []);
});

function awsClient(responses: { statusCode?: number; payload: unknown }[]) {
  const requests: Record<string, unknown>[] = [];
  const client = new CognitoIdentityProviderClient({
    region: boundary.region,
    maxAttempts: 3,
    retryMode: "standard",
    credentials: {
      accessKeyId: "TESTONLY",
      secretAccessKey: "synthetic",
      sessionToken: "synthetic",
    },
    requestHandler: {
      async handle(request: { body?: unknown }) {
        requests.push(JSON.parse(String(request.body)));
        const next = responses.shift();
        assert.ok(next, "Expected an SDK response fixture");
        return {
          response: {
            statusCode: next.statusCode ?? 200,
            headers: { "content-type": "application/x-amz-json-1.1" },
            body: Readable.from([Buffer.from(JSON.stringify(next.payload))]),
          },
        };
      },
    },
  });
  return { client, requests };
}

test("SDK handles throttling and paginates Cognito users and canonical username group reads", async () => {
  const { client, requests } = awsClient([
    { statusCode: 400, payload: { __type: "TooManyRequestsException" } },
    {
      payload: {
        Users: [
          {
            Username: identity(1).username,
            Attributes: [{ Name: "sub", Value: subject(1) }],
          },
        ],
        PaginationToken: "users-page",
      },
    },
    {
      payload: {
        Users: [
          {
            Username: identity(2).username,
            Attributes: [{ Name: "sub", Value: subject(2) }],
          },
        ],
      },
    },
    {
      payload: { Groups: [{ GroupName: "custom" }], NextToken: "groups-page" },
    },
    { payload: { Groups: [{ GroupName: "PATIENT" }] } },
  ]);
  assert.deepEqual(
    (await listPoolIdentities(client, boundary.pool)).map(({ sub }) => sub),
    [subject(1), subject(2)],
  );
  assert.deepEqual(
    await listCognitoGroups(identity(1).username, {
      client,
      config: { userPoolId: boundary.pool },
    }),
    ["custom", "PATIENT"],
  );
  assert.equal(requests.length, 5);
  assert.deepEqual(requests[0], requests[1]);
  assert.equal(requests[2].PaginationToken, "users-page");
  assert.equal(requests[4].NextToken, "groups-page");
  assert.equal(requests[4].Username, identity(1).username);
  client.destroy();
});

test("AWS boundary verification checks STS caller account and exact Cognito pool ARN", async (context) => {
  const { client, requests } = awsClient([
    {
      payload: {
        UserPool: {
          Id: boundary.pool,
          Arn: `arn:aws:cognito-idp:${boundary.region}:${boundary.account}:userpool/${boundary.pool}`,
        },
      },
    },
    {
      payload: {
        UserPool: {
          Id: boundary.pool,
          Arn: `arn:aws:cognito-idp:${boundary.region}:222222222222:userpool/${boundary.pool}`,
        },
      },
    },
  ]);
  let accountId = "222222222222";
  const fetchIdentity: typeof fetch = async (url, options) => {
    assert.equal(url, "https://sts.us-east-1.amazonaws.com/");
    assert.equal(
      new Headers(options?.headers).get("x-amz-security-token"),
      "synthetic",
    );
    return new Response(
      `<GetCallerIdentityResult><Account>${accountId}</Account></GetCallerIdentityResult>`,
    );
  };
  context.mock.method(globalThis, "fetch", fetchIdentity);
  await assert.rejects(
    readAwsBoundary(client, boundary),
    /Unexpected AWS caller account/,
  );
  assert.equal(requests.length, 0);
  accountId = boundary.account;
  assert.deepEqual(await readAwsBoundary(client, boundary), boundary);
  await assert.rejects(
    readAwsBoundary(client, boundary),
    /Unexpected Cognito pool/,
  );
  client.destroy();
});
