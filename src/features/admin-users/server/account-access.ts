import "server-only";

import { randomUUID } from "node:crypto";
import { z } from "zod";
import { hasActionOrigin } from "@/features/auth/server/auth-action-origin";
import { getPermissionAccess } from "@/features/authorization/server/authorization";
import { readSessionKey } from "@/server/config/session-config";
import type {
  AccountAccessControl,
  AccountAccessOperation,
  AccountAccessOutcome,
  AccountAccessResult,
  AccountEnablement,
  AccountRole,
} from "../admin-user-types";
import { withAccountAccessLock } from "./account-access-lock";
import { directoryReferences } from "./admin-user-reference";
import {
  type CognitoFailureCode,
  type DirectoryIdentity,
  getDirectoryCognito,
} from "./cognito-admin";

const mutationInput = z.strictObject({
  reference: z.string().min(1).max(4096),
  expectedState: z.string().min(1).max(4096),
});
const TARGET_CHECK_MS = 6_000;
const PROVIDER_WRITE_MS = 3_000;
const CONFIRMATION_MS = 3_000;

type Cognito = NonNullable<ReturnType<typeof getDirectoryCognito>>;
type References = ReturnType<typeof directoryReferences>;
type Reason =
  | CognitoFailureCode
  | "none"
  | "origin"
  | "invalid-input"
  | "reference"
  | "actor"
  | "actor-unavailable"
  | "configuration"
  | "identity"
  | "self"
  | "admin"
  | "role-issue"
  | "target-unavailable"
  | "expected-state"
  | "coordination-busy"
  | "coordination-failed"
  | "confirmation-failed"
  | "unexpected-state";
type Outcome = { result: AccountAccessOutcome; code: Reason };

function targetEligibility(
  actor: string,
  target: string,
  role: AccountRole,
  enabled: AccountEnablement,
) {
  if (actor === target) return { status: "self" } as const;
  if (role === "ADMIN") return { status: "admin" } as const;
  if (role === "conflicting" || role === "missing")
    return { status: "role-issue" } as const;
  if (role === "unavailable" || enabled === "unavailable")
    return { status: "unavailable" } as const;
  return { status: "eligible", enabled, role } as const;
}

export function accountAccessControl(
  actor: string,
  identity: DirectoryIdentity,
  account: {
    role: AccountRole;
    enabled: AccountEnablement;
    updatedAt: string | null;
  },
  reference: string,
  references: References,
): AccountAccessControl {
  const eligibility = targetEligibility(
    actor,
    identity.sub,
    account.role,
    account.enabled,
  );
  if (eligibility.status !== "eligible") return eligibility;
  return {
    status: "eligible",
    enabled: eligibility.enabled,
    expectedState: references.sealAccess(
      {
        enabled: eligibility.enabled,
        role: eligibility.role,
        updatedAt: account.updatedAt,
      },
      reference,
    ),
  };
}

function outcome(
  status: Exclude<AccountAccessOutcome, { enabled: string }>["status"],
  code: Reason,
): Outcome {
  return { result: { status }, code };
}

async function readTarget(
  cognito: Cognito,
  identity: DirectoryIdentity,
  actor: string,
) {
  const signal = AbortSignal.timeout(TARGET_CHECK_MS);
  const current = await cognito.detail(identity, signal);
  if (current.status === "not-found")
    return {
      status: "blocked",
      failure: outcome("invalid-reference", "identity"),
      verified: false,
    } as const;
  if (current.status === "unavailable")
    return {
      status: "blocked",
      failure: outcome("unavailable", current.code),
      verified: false,
    } as const;
  const role = await cognito.role(identity.username, signal);
  const eligibility = targetEligibility(
    actor,
    identity.sub,
    role,
    current.account.enabled,
  );
  if (eligibility.status === "unavailable")
    return {
      status: "blocked",
      failure: outcome("unavailable", "target-unavailable"),
      verified: true,
    } as const;
  if (eligibility.status !== "eligible")
    return {
      status: "blocked",
      failure: outcome("denied", eligibility.status),
      verified: true,
    } as const;
  return {
    status: "ready",
    state: {
      enabled: eligibility.enabled,
      role: eligibility.role,
      updatedAt: current.account.updatedAt,
    },
  } as const;
}

function actorFailure(status: string) {
  return status === "unavailable"
    ? outcome("unavailable", "actor-unavailable")
    : outcome("denied", "actor");
}

export function suspendAccount(input: unknown) {
  return changeAccountAccess("suspend", input);
}

export function restoreAccount(input: unknown) {
  return changeAccountAccess("restore", input);
}

async function changeAccountAccess(
  operation: AccountAccessOperation,
  input: unknown,
): Promise<AccountAccessResult> {
  const operationId = randomUUID();
  let actor: string | null = null;
  let target: string | null = null;
  let dispatched = false;
  const desired = operation === "suspend" ? "suspended" : "enabled";

  async function execute(): Promise<Outcome> {
    if (!(await hasActionOrigin())) return outcome("denied", "origin");
    const request = mutationInput.safeParse(input);
    if (!request.success) return outcome("denied", "invalid-input");

    const access = await getPermissionAccess("users:manage");
    if (access.status !== "allowed") return actorFailure(access.status);
    actor = access.identity.sub.toLowerCase();
    const cognito = getDirectoryCognito();
    const key = readSessionKey();
    if (!cognito || !key) return outcome("unavailable", "configuration");
    const references = directoryReferences({ key, actor, pool: cognito.pool });
    const { reference, expectedState } = request.data;
    const identity = references.openAccount(reference);
    const expected = references.openAccess(expectedState, reference);
    if (!identity || !expected)
      return outcome("invalid-reference", "reference");
    if (identity.sub === actor) {
      target = actor;
      return outcome("denied", "self");
    }

    const preflight = await readTarget(cognito, identity, actor);
    if (preflight.status === "blocked") {
      if (preflight.verified) target = identity.sub;
      return preflight.failure;
    }
    target = identity.sub;
    const caller = await getPermissionAccess("users:manage", {
      requireEnabled: true,
    });
    if (caller.status !== "allowed") return actorFailure(caller.status);
    if (caller.identity.sub.toLowerCase() !== actor)
      return outcome("denied", "actor");

    const coordinated = await withAccountAccessLock(
      cognito.pool,
      identity.sub,
      async (): Promise<Outcome> => {
        const current = await readTarget(
          cognito,
          identity,
          caller.identity.sub.toLowerCase(),
        );
        if (current.status === "blocked") return current.failure;
        if (current.state.enabled === desired)
          return {
            result: { status: "no-op", enabled: desired },
            code: "none",
          };
        if (
          current.state.enabled !== expected.enabled ||
          current.state.role !== expected.role ||
          current.state.updatedAt !== expected.updatedAt
        )
          return outcome("stale", "expected-state");

        const write =
          operation === "suspend" ? cognito.suspend : cognito.restore;
        dispatched = true;
        const written = await write(
          identity,
          AbortSignal.timeout(PROVIDER_WRITE_MS),
        );
        if (written.status === "rejected") {
          return outcome(
            written.code === "credentials" || written.code === "throttled"
              ? "unavailable"
              : "failed",
            written.code,
          );
        }

        const confirmed = await cognito.detail(
          identity,
          AbortSignal.timeout(CONFIRMATION_MS),
        );
        if (
          confirmed.status === "ready" &&
          confirmed.account.enabled === desired
        )
          return {
            result: { status: "success", enabled: desired },
            code: written.status === "ambiguous" ? written.code : "none",
          };
        return outcome(
          "unconfirmed",
          written.status === "ambiguous"
            ? written.code
            : confirmed.status === "ready"
              ? "unexpected-state"
              : "confirmation-failed",
        );
      },
    );
    return coordinated.status === "completed"
      ? coordinated.value
      : outcome("busy", "coordination-busy");
  }

  const { result, code } = await execute().catch(() =>
    outcome(dispatched ? "unconfirmed" : "unavailable", "coordination-failed"),
  );
  console.info("Admin account access", {
    operation,
    actor,
    target,
    timestamp: new Date().toISOString(),
    operationId,
    outcome: result.status,
    code,
  });
  return { ...result, operationId };
}
