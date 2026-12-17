import "server-only";

import {
  getFreshEnabledSession,
  getSession,
} from "@/features/auth/server/session";
import {
  type DashboardPath,
  getDashboardPath,
  hasPermission,
  type Permission,
} from "../role-policy";

const failureStatus = {
  unauthenticated: 401,
  renewable: 401,
  forbidden: 403,
  unavailable: 503,
} as const;

type AuthorizationFailure = keyof typeof failureStatus;

export class AuthorizationError extends Error {
  readonly status: (typeof failureStatus)[AuthorizationFailure];

  constructor(readonly code: AuthorizationFailure) {
    super("Access could not be granted.");
    this.name = "AuthorizationError";
    this.status = failureStatus[code];
  }
}

export async function getPermissionAccess(
  permission: Permission,
  options?: { requireEnabled?: boolean; requireVerifiedEmail?: boolean },
) {
  const session =
    options?.requireEnabled || options?.requireVerifiedEmail
      ? await getFreshEnabledSession(options)
      : await getSession();
  switch (session.status) {
    case "authenticated": {
      const dashboardPath = getDashboardPath(session.role);
      if (dashboardPath && hasPermission(session.role, permission))
        return {
          status: "allowed",
          user: session.user,
          role: session.role,
          identity: session.identity,
          ...(session.cognitoProfile
            ? { cognitoProfile: session.cognitoProfile }
            : {}),
          dashboardPath,
        } as const;
      return { status: "forbidden", dashboardPath } as const;
    }
    case "signed-out":
      return { status: "unauthenticated" } as const;
    case "renewable":
      return { status: "renewable" } as const;
    case "unavailable":
    case "database-unavailable":
    case "database-error":
      return { status: "unavailable" } as const;
    default:
      return { status: "forbidden", dashboardPath: undefined } as const;
  }
}

export type ProtectedAccessFailure =
  | { status: "renewable" | "unavailable" }
  | { status: "forbidden"; dashboardPath?: DashboardPath };

export async function requirePermission(
  permission: Permission,
  options?: { requireEnabled?: boolean },
) {
  const access = await getPermissionAccess(permission, options);
  if (access.status !== "allowed") throw new AuthorizationError(access.status);
  return { ...access.user, role: access.role };
}
