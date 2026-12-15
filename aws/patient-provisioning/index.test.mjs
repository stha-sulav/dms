import assert from "node:assert/strict";
import { test } from "node:test";
import {
  AdminAddUserToGroupCommand,
  AdminListGroupsForUserCommand,
} from "@aws-sdk/client-cognito-identity-provider";
import { createPatientProvisioner } from "./index.mjs";

const poolId = "us-east-1_example";
const clientId = "synthetic-client";
const userName = "patient-example";
const confirmation = {
  triggerSource: "PostConfirmation_ConfirmSignUp",
  userPoolId: poolId,
  callerContext: { clientId },
  userName,
  request: {
    userAttributes: {
      "custom:dms_public_signup": "v1",
      email_verified: "true",
    },
  },
};
const signIn = {
  ...confirmation,
  triggerSource: "PreAuthentication_Authentication",
};

test("confirmed signup assigns only PATIENT and subsequent invocations leave it in place", async () => {
  const user = { UserPoolId: poolId, Username: userName };
  const sent = [];
  const groups = [];
  const provision = createPatientProvisioner({
    poolId,
    clientId,
    client: {
      async send(command) {
        sent.push(command);
        if (command instanceof AdminListGroupsForUserCommand)
          return { Groups: groups };
        assert.ok(command instanceof AdminAddUserToGroupCommand);
        assert.deepEqual(command.input, { ...user, GroupName: "PATIENT" });
        groups.push({ GroupName: "PATIENT" });
        return {};
      },
    },
  });
  assert.equal(await provision(confirmation), confirmation);
  assert.equal(await provision(signIn), signIn);
  assert.equal(sent.length, 3);
  assert.ok(sent[2] instanceof AdminListGroupsForUserCommand);
});

test("a group on a later page prevents automatic assignment", async () => {
  const tokens = [];
  const provision = createPatientProvisioner({
    poolId,
    clientId,
    client: {
      async send(command) {
        assert.ok(command instanceof AdminListGroupsForUserCommand);
        tokens.push(command.input.NextToken);
        return command.input.NextToken
          ? { Groups: [{ GroupName: "ADMIN" }] }
          : { Groups: [], NextToken: "next-page" };
      },
    },
  });
  assert.equal(await provision(confirmation), confirmation);
  assert.deepEqual(tokens, [undefined, "next-page"]);
});

for (const [name, event] of [
  [
    "password recovery",
    {
      ...confirmation,
      triggerSource: "PostConfirmation_ConfirmForgotPassword",
    },
  ],
  ["wrong pool", { ...confirmation, userPoolId: "us-east-1_other" }],
  [
    "another app client",
    { ...confirmation, callerContext: { clientId: "other-client" } },
  ],
  [
    "administrator-created account",
    {
      ...confirmation,
      request: { userAttributes: { email_verified: "true" } },
    },
  ],
  [
    "unverified email",
    {
      ...confirmation,
      request: {
        userAttributes: {
          "custom:dms_public_signup": "v1",
          email_verified: "false",
        },
      },
    },
  ],
  [
    "unknown sign-in account",
    { ...signIn, request: { ...signIn.request, userNotFound: true } },
  ],
]) {
  test(`${name} never attempts group assignment`, async () => {
    const provision = createPatientProvisioner({
      poolId,
      clientId,
      client: { send: () => assert.fail("Unexpected Cognito API request") },
    });
    assert.equal(await provision(event), event);
  });
}

test("a failed confirmation assignment is safe to retry during sign-in", async () => {
  let additions = 0;
  const provision = createPatientProvisioner({
    poolId,
    clientId,
    client: {
      async send(command) {
        if (command instanceof AdminListGroupsForUserCommand) return {};
        assert.ok(command instanceof AdminAddUserToGroupCommand);
        assert.equal(command.input.GroupName, "PATIENT");
        additions++;
        if (additions === 1)
          throw new Error("synthetic-private-provider-error");
        return {};
      },
    },
  });
  await assert.rejects(provision(confirmation), {
    message: "Patient group provisioning is temporarily unavailable",
  });
  assert.equal(await provision(signIn), signIn);
  assert.equal(additions, 2);
});
