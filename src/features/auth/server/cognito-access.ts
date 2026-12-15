import "server-only";

import {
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

type CognitoAccess =
  | { status: "allowed"; role: ApplicationRole }
  | {
      status:
        | "not-provisioned"
        | "denied"
        | "stale-role"
        | "token-rejected"
        | "unavailable";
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
  if (roles.size !== 1 || !role) return { status: "denied" };

  const acceptance = await getAcceptedCognitoUser(verified, accessToken);
  if (acceptance.status !== "accepted") return { status: acceptance.status };
  try {
    const connection = getCognitoConnection();
    if (!connection) return { status: "unavailable" };
    const currentRoles = new Set(
      (await listCognitoGroups(verified.username, connection)).filter(
        isApplicationRole,
      ),
    );
    if (currentRoles.size === 0) return { status: "not-provisioned" };
    if (currentRoles.size !== 1) return { status: "denied" };
    if (!currentRoles.has(role)) return { status: "stale-role" };
    return { status: "allowed", role };
  } catch {
    return { status: "unavailable" };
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
