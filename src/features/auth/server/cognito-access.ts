import "server-only";

import {
  AdminGetUserCommand,
  GetUserCommand,
  NotAuthorizedException,
  UserNotFoundException,
} from "@aws-sdk/client-cognito-identity-provider";
import {
  type ApplicationRole,
  isApplicationRole,
} from "@/features/authorization/role-policy";
import type { VerifiedTokens } from "@/server/auth/cognito-tokens";
import { getCognitoConnection } from "@/server/aws/cognito-client";
import { getCognitoErrorCode } from "@/server/aws/cognito-error-code";
import { listCognitoGroups } from "./cognito-groups";

const TOKEN_ACCEPTANCE_TIMEOUT_MS = 3_000;

type CognitoAccountState =
  | { status: "enabled" | "disabled" | "denied" }
  | { status: "unavailable"; code: string };

export async function checkCognitoAccountEnabled(
  verified: Pick<VerifiedTokens, "username"> & { identity: { sub: string } },
  options?: { requireVerifiedEmail?: boolean },
): Promise<CognitoAccountState> {
  try {
    const connection = getCognitoConnection();
    if (!connection)
      return { status: "unavailable", code: "COGNITO_CONFIG_MISSING" };
    const account = await connection.client.send(
      new AdminGetUserCommand({
        UserPoolId: connection.config.userPoolId,
        Username: verified.username,
      }),
      { abortSignal: AbortSignal.timeout(TOKEN_ACCEPTANCE_TIMEOUT_MS) },
    );
    const subjects = account.UserAttributes?.filter(
      ({ Name }) => Name === "sub",
    );
    if (
      account.Username !== verified.username ||
      subjects?.length !== 1 ||
      subjects[0]?.Value !== verified.identity.sub
    )
      return { status: "denied" };
    if (account.Enabled === false) return { status: "disabled" };
    if (options?.requireVerifiedEmail && account.Enabled === true) {
      const flags = account.UserAttributes?.filter(
        ({ Name }) => Name === "email_verified",
      );
      if (flags?.length !== 1 || flags[0]?.Value !== "true")
        return { status: "denied" };
    }
    return account.Enabled === true
      ? { status: "enabled" }
      : { status: "unavailable", code: "INVALID_COGNITO_RESPONSE" };
  } catch (error) {
    return error instanceof UserNotFoundException
      ? { status: "denied" }
      : { status: "unavailable", code: getCognitoErrorCode(error) };
  }
}

type CognitoAccess =
  | { status: "allowed"; role: ApplicationRole; account: AcceptedCognitoUser }
  | { status: "denied"; reason?: "conflicting-roles" }
  | {
      status: "unavailable";
      operation: "GetUser scope" | "GetUser" | "AdminListGroupsForUser";
      code?: string;
    }
  | {
      status: "not-provisioned" | "stale-role" | "token-rejected";
    };

export async function checkCognitoAccess(
  verified: TokenIdentity,
  accessToken: string,
): Promise<CognitoAccess> {
  const groups = verified.groups;
  if (groups === undefined) return { status: "not-provisioned" };
  if (
    !Array.isArray(groups) ||
    groups.some((group) => typeof group !== "string")
  )
    return { status: "denied" };

  const roles = new Set(groups.filter(isApplicationRole));
  if (roles.size === 0) return { status: "not-provisioned" };
  const [role] = roles;
  if (roles.size !== 1 || !role)
    return { status: "denied", reason: "conflicting-roles" };

  const acceptance = await getAcceptedCognitoUser(verified, accessToken);
  if (acceptance.status === "unavailable")
    return {
      status: "unavailable",
      operation: verified.canCheckSession ? "GetUser" : "GetUser scope",
    };
  if (acceptance.status !== "accepted") return { status: acceptance.status };
  try {
    const connection = getCognitoConnection();
    if (!connection)
      return {
        status: "unavailable",
        operation: "AdminListGroupsForUser",
        code: "COGNITO_CONFIG_MISSING",
      };
    const currentRoles = new Set(
      (await listCognitoGroups(verified.username, connection)).filter(
        isApplicationRole,
      ),
    );
    if (currentRoles.size === 0) return { status: "not-provisioned" };
    if (currentRoles.size !== 1)
      return { status: "denied", reason: "conflicting-roles" };
    if (!currentRoles.has(role)) return { status: "stale-role" };
    return { status: "allowed", role, account: acceptance };
  } catch (error) {
    return {
      status: "unavailable",
      operation: "AdminListGroupsForUser",
      code: getCognitoErrorCode(error),
    };
  }
}

type TokenIdentity = Pick<
  VerifiedTokens,
  "username" | "groups" | "canCheckSession"
> & {
  identity: { sub: string };
};

type AcceptedCognitoUser = Extract<
  Awaited<ReturnType<typeof getAcceptedCognitoUser>>,
  { status: "accepted" }
>;

export async function getAcceptedCognitoUser(
  verified: TokenIdentity,
  accessToken: string,
) {
  if (!verified.canCheckSession) return { status: "unavailable" } as const;

  try {
    const connection = getCognitoConnection();
    if (!connection) return { status: "unavailable" } as const;

    const user = await connection.client.send(
      new GetUserCommand({ AccessToken: accessToken }),
      { abortSignal: AbortSignal.timeout(TOKEN_ACCEPTANCE_TIMEOUT_MS) },
    );
    const subjects = user.UserAttributes?.filter(({ Name }) => Name === "sub");
    if (
      user.Username !== verified.username ||
      subjects?.length !== 1 ||
      subjects[0]?.Value !== verified.identity.sub
    )
      return { status: "denied" } as const;
    return {
      status: "accepted",
      attributes: user.UserAttributes ?? [],
      usesSmsMfa: Boolean(
        user.UserMFASettingList?.includes("SMS_MFA") ||
          user.PreferredMfaSetting === "SMS_MFA" ||
          user.MFAOptions?.some(
            ({ DeliveryMedium }) => DeliveryMedium === "SMS",
          ),
      ),
    } as const;
  } catch (error) {
    return {
      status:
        error instanceof NotAuthorizedException ||
        error instanceof UserNotFoundException
          ? "token-rejected"
          : "unavailable",
    } as const;
  }
}
