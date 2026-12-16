import "server-only";

import {
  GetUserAttributeVerificationCodeCommand,
  VerifyUserAttributeCommand,
} from "@aws-sdk/client-cognito-identity-provider";
import type { cookies } from "next/headers";
import { getProfessionalCognito } from "@/features/admin-users/server/cognito-admin";
import {
  matchesProfessionalAccount,
  professionalProvisioningEnabled,
} from "@/features/admin-users/server/professional-provisioning";
import {
  getProfessionalOperation,
  type ProvisioningOperation,
} from "@/features/admin-users/server/professional-provisioning-repository";
import {
  type UnverifiedEmailTokens,
  verifyCognitoTokens,
} from "@/server/auth/cognito-tokens";
import { getCognitoConnection } from "@/server/aws/cognito-client";
import { checkCognitoAccess } from "./cognito-access";
import {
  revokeCognitoToken,
  type SessionTokens,
} from "./cognito-authentication";
import {
  clearVerificationCookie,
  startVerificationContext,
  withVerificationContext,
} from "./professional-verification-context";

type CookieStore = Awaited<ReturnType<typeof cookies>>;
const moduleDeadline = () => ({ abortSignal: AbortSignal.timeout(3_000) });

async function checkProfessional(
  verified: UnverifiedEmailTokens,
  accessToken: string,
  operation?: ProvisioningOperation,
) {
  if (
    !verified.canCheckSession ||
    !Array.isArray(verified.groups) ||
    !verified.groups.some(
      (group) => group === "DOCTOR" || group === "NUTRITIONIST",
    )
  )
    return;
  const connection = getCognitoConnection();
  const cognito = getProfessionalCognito(connection);
  if (!connection || !cognito) return;
  const access = await checkCognitoAccess(verified, accessToken);
  if (
    access.status !== "allowed" ||
    (access.role !== "DOCTOR" && access.role !== "NUTRITIONIST")
  )
    return;
  const account = await cognito.read(verified.username);
  if (
    !account?.identity ||
    account.identity.sub !== verified.identity.sub ||
    account.identity.username !== verified.username ||
    !account.reference ||
    account.enabled !== "enabled" ||
    account.confirmation !== "CONFIRMED" ||
    account.email?.trim().toLowerCase() !==
      verified.identity.email.trim().toLowerCase()
  )
    return;
  const record =
    operation ??
    (await getProfessionalOperation(cognito.pool, account.reference));
  if (
    !record ||
    record.userPoolId !== cognito.pool ||
    record.reviewRequired ||
    record.requestedRole !== access.role ||
    !record.lastInvitationAttemptAt ||
    (record.stage !== "READY_TO_INVITE" &&
      record.stage !== "INVITATION_ACCEPTED") ||
    record.cognitoSub !== verified.identity.sub ||
    record.cognitoUsername !== verified.username ||
    !matchesProfessionalAccount(account, record)
  )
    return;
  return { record, account, connection, cognito };
}

export async function beginProfessionalEmailVerification(
  store: CookieStore,
  verified: UnverifiedEmailTokens,
  tokens: SessionTokens,
) {
  if (!professionalProvisioningEnabled()) return false;
  try {
    const checked = await checkProfessional(verified, tokens.accessToken);
    if (!checked || checked.account.emailVerification !== "unverified")
      return false;
    return await startVerificationContext(
      store,
      checked.record.id,
      tokens,
      Math.min(verified.accessExpiresAt, verified.idExpiresAt),
    );
  } catch {
    return false;
  }
}

function maskEmail(email: string) {
  const index = email.lastIndexOf("@");
  return `${email.slice(0, 1)}•••${email.slice(index)}`;
}

export async function manageProfessionalVerification(
  store: CookieStore,
  action: "read" | "send" | "verify" | "cancel",
  code?: string,
) {
  if (action !== "cancel" && !professionalProvisioningEnabled())
    return { status: "expired" } as const;
  try {
    let discardToken: string | undefined;
    const result = await withVerificationContext(
      store,
      action,
      async (context, invalidate) => {
        const { tokens, operation } = context;
        if (action === "cancel") {
          await invalidate();
          discardToken = tokens.refreshToken;
          return { status: "cancelled" } as const;
        }
        const verified = await verifyCognitoTokens(
          tokens.accessToken,
          tokens.idToken,
          true,
        );
        if (verified.status !== "professional-email-candidate")
          return { status: "expired" } as const;
        const checked = await checkProfessional(
          verified,
          tokens.accessToken,
          operation,
        );
        if (!checked) return { status: "denied" } as const;
        if (action === "read")
          return {
            status: "ready",
            destination: maskEmail(operation.normalizedEmail),
            expiresAt: context.expiresAt.toISOString(),
            hasRequestedCode: context.lastCodeAttemptAt !== null,
          } as const;
        const {
          account,
          connection: { singleAttemptClient },
          cognito,
        } = checked;
        const input = {
          AccessToken: tokens.accessToken,
          AttributeName: "email",
        };
        try {
          if (account.emailVerification !== "verified") {
            if (account.emailVerification !== "unverified")
              return { status: "denied" } as const;
            if (action === "send") {
              await singleAttemptClient.send(
                new GetUserAttributeVerificationCodeCommand(input),
                moduleDeadline(),
              );
              return { status: "sent" } as const;
            }
            if (!code || !/^[0-9]{6}$/.test(code))
              return { status: "invalid-code" } as const;
            await singleAttemptClient.send(
              new VerifyUserAttributeCommand({ ...input, Code: code }),
              moduleDeadline(),
            );
            const confirmed = await cognito.read(verified.username);
            if (
              !confirmed ||
              confirmed.enabled !== "enabled" ||
              confirmed.emailVerification !== "verified" ||
              !matchesProfessionalAccount(confirmed, operation)
            )
              return { status: "unconfirmed" } as const;
          }
          await invalidate();
          discardToken = tokens.refreshToken;
          return { status: "verified" } as const;
        } catch (error) {
          const name = error instanceof Error ? error.name : "";
          if (name === "CodeMismatchException")
            return { status: "invalid-code" } as const;
          if (name === "ExpiredCodeException")
            return { status: "expired-code" } as const;
          return { status: "unconfirmed" } as const;
        }
      },
    );
    if (discardToken) await revokeCognitoToken(discardToken);
    if (
      action === "cancel" ||
      (action !== "read" &&
        (result.status === "verified" || result.status === "expired"))
    )
      clearVerificationCookie(store);
    return result;
  } catch {
    if (action === "cancel") clearVerificationCookie(store);
    return { status: "unavailable" } as const;
  }
}
