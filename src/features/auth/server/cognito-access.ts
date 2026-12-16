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
import { listCognitoGroups } from "./cognito-groups";

const TOKEN_ACCEPTANCE_TIMEOUT_MS = 3_000;

export async function checkCognitoAccountEnabled(
  verified: VerifiedTokens,
): Promise<"enabled" | "disabled" | "denied" | "unavailable"> {
  try {
    const connection = getCognitoConnection();
    if (!connection) return "unavailable";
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
      return "denied";
    if (account.Enabled === false) return "disabled";
    return account.Enabled === true ? "enabled" : "unavailable";
  } catch (error) {
    return error instanceof UserNotFoundException ? "denied" : "unavailable";
  }
}

type CognitoAccess =
  | { status: "allowed"; role: ApplicationRole }
  | { status: "denied"; reason?: "conflicting-roles" }
  | {
      status: "unavailable";
      operation: "GetUser scope" | "GetUser" | "AdminListGroupsForUser";
    }
  | {
      status: "not-provisioned" | "stale-role" | "token-rejected";
    };

export async function checkCognitoAccess(
  verified: VerifiedTokens,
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
      return { status: "unavailable", operation: "AdminListGroupsForUser" };
    const currentRoles = new Set(
      (await listCognitoGroups(verified.username, connection)).filter(
        isApplicationRole,
      ),
    );
    if (currentRoles.size === 0) return { status: "not-provisioned" };
    if (currentRoles.size !== 1)
      return { status: "denied", reason: "conflicting-roles" };
    if (!currentRoles.has(role)) return { status: "stale-role" };
    return { status: "allowed", role };
  } catch {
    return { status: "unavailable", operation: "AdminListGroupsForUser" };
  }
}

export async function getAcceptedCognitoUser(
  verified: VerifiedTokens,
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
