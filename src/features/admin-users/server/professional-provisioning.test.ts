import assert from "node:assert/strict";
import { mock, test } from "node:test";
import type { getProfessionalCognito } from "./cognito-admin";
import {
  advanceProfessionalOperation,
  professionalProvisioningEnabled,
} from "./professional-provisioning";
import type {
  ProvisioningOperation,
  withProfessionalClaim,
} from "./professional-provisioning-repository";

const id = "8bea3cb2-93a0-4748-a1ae-a0b8d3e28ac0";
const subject = "8071799c-4713-434d-970c-3a6dac7b03a5";
const actor = "91df46a8-5d22-46a5-9477-a6c297cbb5b8";
const identity = { sub: subject, username: "canonical-professional" };
const email = "professional@example.test";
type Cognito = NonNullable<ReturnType<typeof getProfessionalCognito>>;
type Account = NonNullable<Awaited<ReturnType<Cognito["read"]>>>;
type Update = Parameters<Parameters<typeof withProfessionalClaim>[2]>[1];

function fixture(role: ProvisioningOperation["requestedRole"] = "DOCTOR") {
  let clock = Date.UTC(2026, 0, 2);
  let current: ProvisioningOperation = {
    id,
    userPoolId: "fixture-pool",
    normalizedEmail: email,
    requestedRole: role,
    requestedBy: actor,
    requestedFullName: "Synthetic Professional",
    cognitoUsername: null,
    cognitoSub: null,
    stage: "RESERVED",
    pendingWrite: null,
    lastErrorCode: null,
    reviewRequired: null,
    claimId: null,
    claimExpiresAt: null,
    lastInvitationAttemptAt: null,
    completedAt: null,
    createdAt: new Date(clock),
    updatedAt: new Date(clock),
  };
  const account = {
    identity,
    name: "Synthetic Professional",
    email,
    reference: id,
    hasPublicMarker: false,
    emailVerification: "unverified",
    enabled: "enabled",
    confirmation: "FORCE_CHANGE_PASSWORD",
    createdAt: null,
    updatedAt: null,
  } satisfies Account;
  let providerAccount: Account | null = null;
  let groups: string[] = [];
  const writes: string[] = [];
  const update = mock.fn<Update>(async ({ markInvitationAttempt, ...data }) => {
    current = { ...current, ...data };
    if (markInvitationAttempt)
      current.lastInvitationAttemptAt = new Date(clock);
    return current;
  });
  const authorize = mock.fn(async () => true);
  const provider = {
    pool: current.userPoolId,
    read: mock.fn<Cognito["read"]>(async () => providerAccount),
    groups: mock.fn<Cognito["groups"]>(async () => groups),
    create: mock.fn<Cognito["create"]>(async (address, _name, reference) => {
      assert.equal(address, email);
      assert.equal(reference, id);
      assert.equal(current.pendingWrite, "create");
      writes.push("create");
      providerAccount = account;
      return { username: identity.username, sub: identity.sub, invalid: false };
    }),
    assign: mock.fn<Cognito["assign"]>(async (username, requestedRole) => {
      assert.equal(username, identity.username);
      assert.equal(requestedRole, role);
      assert.equal(current.pendingWrite, "group");
      writes.push("group");
      groups = [role];
    }),
    invite: mock.fn<Cognito["invite"]>(async (address) => {
      assert.equal(address, email);
      assert.equal(
        current.stage === "READY_TO_INVITE" ||
          current.stage === "INVITATION_ACCEPTED",
        true,
      );
      assert.equal(current.pendingWrite, "invite");
      assert.equal(current.lastInvitationAttemptAt?.getTime(), clock);
      assert.deepEqual(groups, [role]);
      writes.push("invite");
      return { username: identity.username, sub: identity.sub, invalid: false };
    }),
  };
  return {
    provider,
    account,
    writes,
    update,
    authorize,
    setAccount: (value: Account | null) => {
      providerAccount = value;
    },
    setGroups: (value: string[]) => {
      groups = value;
    },
    advanceClock: () => {
      clock += 5 * 60_000;
    },
    get current() {
      return current;
    },
    run: (action: "create" | "recover" | "resend" = "create") =>
      advanceProfessionalOperation({
        operation: current,
        update,
        dispatch: (write) => write(),
        cognito: provider,
        actor,
        action,
        authorize,
        now: () => clock,
      }),
  };
}

for (const role of ["DOCTOR", "NUTRITIONIST"] as const) {
  test(`provisions and invites a ${role} after confirming the exclusive group`, async (t) => {
    t.mock.method(console, "info", () => {});
    const f = fixture(role);
    assert.equal(await f.run(), "accepted");
    assert.deepEqual(f.writes, ["create", "group", "invite"]);
    assert.equal(f.current.stage, "INVITATION_ACCEPTED");
    assert.equal(f.current.cognitoSub, subject);
    assert.equal(f.current.cognitoUsername, identity.username);
    assert.equal(f.current.requestedFullName, null);
    assert.equal(f.current.pendingWrite, null);
    assert.ok(f.current.completedAt);
  });
}

test("the release gate defaults to disabled and accepts only literal true", (t) => {
  const original = process.env.PROFESSIONAL_PROVISIONING_ENABLED;
  t.after(() => {
    if (original === undefined)
      delete process.env.PROFESSIONAL_PROVISIONING_ENABLED;
    else process.env.PROFESSIONAL_PROVISIONING_ENABLED = original;
  });
  delete process.env.PROFESSIONAL_PROVISIONING_ENABLED;
  assert.equal(professionalProvisioningEnabled(), false);
  process.env.PROFESSIONAL_PROVISIONING_ENABLED = "1";
  assert.equal(professionalProvisioningEnabled(), false);
  process.env.PROFESSIONAL_PROVISIONING_ENABLED = "true";
  assert.equal(professionalProvisioningEnabled(), true);
});

for (const change of [
  { reference: undefined },
  { reference: "invalid" },
  { hasPublicMarker: true },
  { identity: { ...identity, sub: actor } },
  { identity: { ...identity, username: "wrong-username" } },
] satisfies Partial<Account>[]) {
  test(`created identity with changed ${Object.keys(change).join(", ")} requires review`, async (t) => {
    t.mock.method(console, "info", () => {});
    const f = fixture();
    f.provider.create.mock.mockImplementationOnce(async () => {
      f.setAccount({ ...f.account, ...change });
      return { ...identity, invalid: false };
    });
    assert.equal(await f.run(), "review");
    assert.ok(f.current.reviewRequired);
    assert.equal(f.current.cognitoSub, null);
    assert.equal(f.provider.assign.mock.callCount(), 0);
    assert.equal(f.provider.invite.mock.callCount(), 0);
  });
}

test("preexisting identity cannot be adopted without a durable create attempt", async (t) => {
  t.mock.method(console, "info", () => {});
  const f = fixture();
  f.setAccount(f.account);
  assert.equal(await f.run(), "review");
  assert.deepEqual(f.writes, []);
});

test("Cognito duplicate rejection protects against a collision after the lookup", async (t) => {
  t.mock.method(console, "info", () => {});
  const f = fixture();
  f.provider.create.mock.mockImplementationOnce(async () => {
    throw Object.assign(new Error("private provider detail"), {
      name: "UsernameExistsException",
    });
  });
  assert.equal(await f.run(), "review");
  assert.equal(f.current.lastErrorCode, "duplicate");
  assert.equal(f.current.cognitoSub, null);
  assert.equal(f.provider.assign.mock.callCount(), 0);
});

test("read state is reconciled after both a lost creation and a lost group response", async (t) => {
  t.mock.method(console, "info", () => {});
  const f = fixture();
  f.provider.create.mock.mockImplementationOnce(async () => {
    f.setAccount(f.account);
    throw new Error("connection lost");
  });
  f.provider.assign.mock.mockImplementationOnce(async () => {
    f.setGroups(["DOCTOR"]);
    throw new Error("connection lost");
  });
  assert.equal(await f.run(), "pending");
  assert.equal(f.current.pendingWrite, "create");
  assert.equal(await f.run("recover"), "pending");
  assert.equal(f.current.pendingWrite, "group");
  assert.equal(await f.run("recover"), "accepted");
  assert.equal(f.provider.create.mock.callCount(), 1);
  assert.equal(f.provider.assign.mock.callCount(), 1);
});

test("unknown creation without matching provenance is held for owner review", async (t) => {
  t.mock.method(console, "info", () => {});
  const f = fixture();
  f.provider.create.mock.mockImplementationOnce(async () => {
    throw new Error("response lost");
  });
  assert.equal(await f.run(), "pending");
  assert.equal(await f.run("recover"), "review");
  assert.equal(f.provider.create.mock.callCount(), 1);
});

test("ambiguous resend requires cooldown and a deliberate resend", async (t) => {
  t.mock.method(console, "info", () => {});
  const f = fixture();
  f.provider.invite.mock.mockImplementationOnce(async () => {
    throw new Error("timed out");
  });
  assert.equal(await f.run(), "unknown");
  assert.equal(f.current.pendingWrite, "invite");
  assert.equal(await f.run("resend"), "cooldown");
  f.advanceClock();
  assert.equal(await f.run("recover"), "unknown");
  assert.equal(f.provider.invite.mock.callCount(), 1);
  assert.equal(await f.run("resend"), "accepted");
  const completedAt = f.current.completedAt;
  f.advanceClock();
  assert.equal(await f.run("resend"), "accepted");
  assert.equal(f.current.completedAt, completedAt);
});

test("a verified role removed before resend is never restored", async (t) => {
  t.mock.method(console, "info", () => {});
  const f = fixture();
  await f.run();
  f.advanceClock();
  f.setGroups([]);
  assert.equal(await f.run("resend"), "review");
  assert.equal(f.provider.assign.mock.callCount(), 1);
  assert.equal(f.provider.invite.mock.callCount(), 1);
});

test("an unexpected group blocks the initial invitation", async (t) => {
  t.mock.method(console, "info", () => {});
  const f = fixture();
  f.setGroups(["PATIENT"]);
  assert.equal(await f.run(), "review");
  assert.equal(f.provider.invite.mock.callCount(), 0);
});

test("email lookup with a changed binding blocks resend", async (t) => {
  t.mock.method(console, "info", () => {});
  const f = fixture();
  await f.run();
  f.advanceClock();
  f.setAccount({ ...f.account, identity: { ...identity, sub: actor } });
  assert.equal(await f.run("resend"), "review");
  assert.equal(f.provider.invite.mock.callCount(), 1);
});

test("a confirmed account cannot receive a temporary password resend", async (t) => {
  t.mock.method(console, "info", () => {});
  const f = fixture();
  await f.run();
  f.advanceClock();
  f.setAccount({ ...f.account, confirmation: "CONFIRMED" });
  assert.equal(await f.run("resend"), "password-completed");
  assert.equal(f.provider.invite.mock.callCount(), 1);
});

for (const name of ["ExpiredTokenException", "TooManyRequestsException"]) {
  test(`known provider rejection ${name} allows explicit recovery`, async (t) => {
    t.mock.method(console, "info", () => {});
    const f = fixture();
    f.provider.create.mock.mockImplementationOnce(async () => {
      throw Object.assign(new Error("private"), { name });
    });
    assert.equal(await f.run(), "pending");
    assert.equal(f.current.pendingWrite, null);
    assert.equal(await f.run("recover"), "accepted");
  });
}

test("authorizer and durable persistence must succeed before any provider write", async (t) => {
  t.mock.method(console, "info", () => {});
  const f = fixture();
  f.authorize.mock.mockImplementationOnce(async () => false);
  assert.equal(await f.run(), "denied");
  f.update.mock.mockImplementationOnce(async () => {
    throw new Error("database unavailable");
  });
  assert.equal(await f.run("recover"), "pending");
  assert.equal(f.provider.create.mock.callCount(), 0);
});
