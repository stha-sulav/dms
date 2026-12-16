import "server-only";

import { randomUUID } from "node:crypto";
import type {
  DirectoryIdentity,
  getProfessionalCognito,
} from "./cognito-admin";
import { professionalWriteFailure } from "./cognito-admin";
import {
  INVITATION_COOLDOWN_MS,
  type ProvisioningDispatch,
  type ProvisioningOperation,
  type withProfessionalClaim,
} from "./professional-provisioning-repository";

export const professionalProvisioningEnabled = () =>
  process.env.PROFESSIONAL_PROVISIONING_ENABLED === "true";

type Cognito = NonNullable<ReturnType<typeof getProfessionalCognito>>;
type Account = Awaited<ReturnType<Cognito["read"]>>;
type RunClaim = Parameters<typeof withProfessionalClaim>[2];
type Update = Parameters<RunClaim>[1];
export type ProvisioningAction = "create" | "recover" | "resend";

export function provisioningAudit(event: {
  operationId?: string;
  actor: string | null;
  target?: string | null;
  action: string;
  outcome: string;
  code?: string;
}) {
  console.info("Admin professional provisioning", {
    ...event,
    operationId: event.operationId ?? randomUUID(),
    timestamp: new Date().toISOString(),
  });
}

export function matchesProfessionalAccount(
  account: Account,
  operation: ProvisioningOperation,
  identity?: DirectoryIdentity,
) {
  return (
    !!account?.identity &&
    (!identity ||
      (account.identity.sub === identity.sub &&
        account.identity.username === identity.username)) &&
    (!operation.cognitoSub || operation.cognitoSub === account.identity.sub) &&
    (!operation.cognitoUsername ||
      operation.cognitoUsername === account.identity.username) &&
    account.email?.trim().toLowerCase() === operation.normalizedEmail &&
    account.reference === operation.id &&
    !account.hasPublicMarker
  );
}

function responseMatches(
  identity: DirectoryIdentity,
  response?: Awaited<ReturnType<Cognito["create"]>>,
) {
  return (
    !response ||
    (!response.invalid &&
      (response.username === undefined ||
        response.username === identity.username) &&
      (response.sub === undefined || response.sub === identity.sub))
  );
}

export function hasOnlyProfessionalGroup(groups: string[], role: string) {
  return groups.length > 0 && groups.every((group) => group === role);
}

export async function advanceProfessionalOperation({
  operation,
  update,
  dispatch,
  cognito,
  action,
  actor,
  authorize,
  now = Date.now,
}: {
  operation: ProvisioningOperation;
  update: Update;
  dispatch: ProvisioningDispatch;
  cognito: Cognito;
  action: ProvisioningAction;
  actor: string;
  authorize: () => Promise<boolean>;
  now?: () => number;
}) {
  let current = operation;
  let step: "create" | "group" | "invite" | undefined;
  const save: Update = async (data) => {
    current = await update(data);
    return current;
  };
  const audit = (name: string, outcome: string, code?: string) =>
    provisioningAudit({
      operationId: current.id,
      actor,
      target: current.cognitoSub,
      action: name,
      outcome,
      code,
    });
  const review = async (code: string) => {
    await save({ reviewRequired: new Date(now()), lastErrorCode: code });
    audit(step ?? action, "review", code);
    return "review" as const;
  };
  const pending = async (code: string) => {
    await save({ lastErrorCode: code });
    return "pending" as const;
  };
  const eligible = (account: Account) =>
    matchesProfessionalAccount(account, current) &&
    account?.enabled === "enabled" &&
    account.confirmation === "FORCE_CHANGE_PASSWORD" &&
    account.emailVerification === "unverified";
  const providerError = async (error: unknown) => {
    const failure = professionalWriteFailure(error);
    audit(step ?? action, failure.status, failure.code);
    if (failure.code === "duplicate") return review(failure.code);
    await save({
      ...(failure.status === "rejected" &&
      !(step === "invite" && operation.pendingWrite === "invite")
        ? { pendingWrite: null }
        : {}),
      lastErrorCode: failure.code,
    });
    return failure.status === "ambiguous" && step === "invite"
      ? "unknown"
      : "pending";
  };

  if (current.userPoolId !== cognito.pool || current.reviewRequired)
    return "review";
  if (
    action === "resend" &&
    current.stage !== "READY_TO_INVITE" &&
    current.stage !== "INVITATION_ACCEPTED"
  )
    return "pending";
  try {
    let account = await cognito.read(current.normalizedEmail);
    if (current.stage === "RESERVED") {
      step = "create";
      let response: Awaited<ReturnType<Cognito["create"]>> | undefined;
      const name = current.requestedFullName;
      if (!account && !current.pendingWrite && name) {
        if (!(await authorize())) return "denied";
        await save({ pendingWrite: "create", lastErrorCode: null });
        audit(step, "attempt");
        try {
          response = await dispatch(() =>
            cognito.create(current.normalizedEmail, name, current.id),
          );
        } catch (error) {
          return providerError(error);
        }
        account = await cognito.read(current.normalizedEmail);
        if (!account) return pending("creation-unconfirmed");
      }
      if (!account) return review("creation-unresolved");
      if (
        !account.identity ||
        !current.pendingWrite ||
        !eligible(account) ||
        !responseMatches(account.identity, response)
      )
        return review("identity-conflict");
      const canonical = await cognito.read(account.identity.username);
      if (
        !matchesProfessionalAccount(canonical, current, account.identity) ||
        !eligible(canonical)
      )
        return review("identity-conflict");
      const initialGroups = await cognito.groups(account.identity.username);
      if (
        initialGroups.length &&
        !hasOnlyProfessionalGroup(initialGroups, current.requestedRole)
      )
        return review("role-divergence");
      await save({
        cognitoSub: account.identity.sub,
        cognitoUsername: account.identity.username,
        requestedFullName: null,
        stage: "ACCOUNT_CREATED",
        pendingWrite: null,
        lastErrorCode: null,
      });
      audit(step, "confirmed");
    }

    if (!account?.identity || !matchesProfessionalAccount(account, current))
      return review("identity-conflict");
    const { username } = account.identity;
    if (account.enabled !== "enabled") return review("account-disabled");
    if (account.confirmation === "CONFIRMED") {
      const groups = await cognito.groups(username);
      if (!hasOnlyProfessionalGroup(groups, current.requestedRole))
        return review("role-divergence");
      return account.emailVerification === "verified"
        ? "email-verified"
        : "password-completed";
    }
    if (!eligible(account)) return review("account-state");

    step = "group";
    let groups = await cognito.groups(username);
    if (current.stage === "ACCOUNT_CREATED") {
      if (groups.length === 0 && !current.pendingWrite) {
        if (!(await authorize())) return "denied";
        if (!eligible(await cognito.read(username)))
          return review("identity-conflict");
        if ((await cognito.groups(username)).length !== 0)
          return pending("role-changed");
        await save({ pendingWrite: "group", lastErrorCode: null });
        audit(step, "attempt");
        try {
          await dispatch(() => cognito.assign(username, current.requestedRole));
        } catch (error) {
          return providerError(error);
        }
        groups = await cognito.groups(username);
        if (groups.length === 0) return pending("role-unconfirmed");
      }
      if (!hasOnlyProfessionalGroup(groups, current.requestedRole))
        return review("role-divergence");
      await save({
        stage: "GROUP_ASSIGNED",
        pendingWrite: null,
        lastErrorCode: null,
      });
      audit(step, "confirmed");
    }
    if (!hasOnlyProfessionalGroup(groups, current.requestedRole))
      return review("role-divergence");
    if (current.stage === "GROUP_ASSIGNED")
      await save({ stage: "READY_TO_INVITE" });

    step = "invite";
    if (action !== "resend" && current.lastInvitationAttemptAt)
      return current.pendingWrite === "invite"
        ? "unknown"
        : current.stage === "INVITATION_ACCEPTED"
          ? "accepted"
          : "pending";
    if (
      current.lastInvitationAttemptAt &&
      now() - current.lastInvitationAttemptAt.getTime() < INVITATION_COOLDOWN_MS
    )
      return "cooldown";
    if (!(await authorize())) return "denied";
    if (
      !hasOnlyProfessionalGroup(
        await cognito.groups(username),
        current.requestedRole,
      )
    )
      return review("role-divergence");
    account = await cognito.read(current.normalizedEmail);
    if (!account?.identity || !eligible(account))
      return review("invitation-ineligible");
    await save({
      pendingWrite: "invite",
      lastErrorCode: null,
      markInvitationAttempt: true,
    });
    audit(step, "attempt");
    let response: Awaited<ReturnType<Cognito["invite"]>>;
    try {
      response = await dispatch(() => cognito.invite(current.normalizedEmail));
    } catch (error) {
      return providerError(error);
    }
    if (!responseMatches(account.identity, response))
      return review("invitation-identity");
    const confirmed = await cognito.read(current.normalizedEmail);
    if (!confirmed) return pending("invitation-unconfirmed");
    if (
      !matchesProfessionalAccount(confirmed, current) ||
      confirmed.enabled !== "enabled" ||
      (confirmed.confirmation !== "FORCE_CHANGE_PASSWORD" &&
        confirmed.confirmation !== "CONFIRMED") ||
      !hasOnlyProfessionalGroup(
        await cognito.groups(username),
        current.requestedRole,
      )
    )
      return review("invitation-state");
    await save({
      stage: "INVITATION_ACCEPTED",
      pendingWrite: null,
      lastErrorCode: null,
      completedAt: current.completedAt ?? new Date(now()),
    });
    audit(step, "accepted");
    return "accepted";
  } catch (error) {
    const { code } = professionalWriteFailure(error);
    audit(step ?? action, "unconfirmed", code);
    // If persistence is unavailable, the durable attempt marker remains in place.
    return pending(code);
  }
}
