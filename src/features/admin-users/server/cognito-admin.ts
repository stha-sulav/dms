import "server-only";

import {
  AdminAddUserToGroupCommand,
  AdminCreateUserCommand,
  AdminDisableUserCommand,
  AdminEnableUserCommand,
  AdminGetUserCommand,
  ListUsersCommand,
  UserStatusType,
} from "@aws-sdk/client-cognito-identity-provider";
import { z } from "zod";
import type { professionalRoles } from "@/db/schema/professional-provisioning";
import { listCognitoGroups } from "@/features/auth/server/cognito-groups";
import { isApplicationRole } from "@/features/authorization/role-policy";
import { getCognitoConnection } from "@/server/aws/cognito-client";
import type {
  AccountConfirmation,
  AccountEnablement,
  AccountRole,
  DirectoryAccount,
} from "../admin-user-types";

export const directoryIdentity = z.strictObject({
  sub: z.guid().transform((sub) => sub.toLowerCase()),
  username: z
    .string()
    .min(1)
    .max(128)
    .refine((value) => value.trim() === value),
});
export type DirectoryIdentity = z.output<typeof directoryIdentity>;

const userStatus = z.enum(UserStatusType);
export const providerToken = z
  .string()
  .min(1)
  .max(8192)
  .regex(/^[!-~]+$/);

type Connection = NonNullable<ReturnType<typeof getCognitoConnection>>;
export type ProfessionalRole = (typeof professionalRoles)[number];

const PROVISIONING_REF = "custom:dms_provisioning_ref";
const PUBLIC_SIGNUP = "custom:dms_public_signup";
const providerDeadline = () => ({ abortSignal: AbortSignal.timeout(3_000) });

export function professionalWriteFailure(error: unknown) {
  if (
    error instanceof Error &&
    (error.name === "UsernameExistsException" ||
      error.name === "AliasExistsException")
  )
    return { status: "rejected", code: "duplicate" } as const;
  const code = failureCode(error);
  return {
    status:
      code === "timeout" || code === "provider-unavailable"
        ? "ambiguous"
        : "rejected",
    code,
  } as const;
}

export function getProfessionalCognito(connection = getCognitoConnection()) {
  if (!connection) return null;
  const {
    config: { userPoolId },
    client,
    singleAttemptClient,
  } = connection;
  return {
    pool: userPoolId,
    async read(username: string) {
      try {
        const response = await client.send(
          new AdminGetUserCommand({
            UserPoolId: userPoolId,
            Username: username,
          }),
          providerDeadline(),
        );
        const account = projectAccount(response, response.UserAttributes);
        const attributes = response.UserAttributes ?? [];
        const references = attributes.filter(
          ({ Name }) => Name === PROVISIONING_REF,
        );
        return {
          ...account,
          emailVerification: attributes.some(
            ({ Name }) => Name === "email_verified",
          )
            ? account.emailVerification
            : ("unverified" as const),
          reference: references.length === 1 ? references[0]?.Value : undefined,
          hasPublicMarker: attributes.some(
            ({ Name }) => Name === PUBLIC_SIGNUP,
          ),
        };
      } catch (error) {
        if (failureCode(error) === "not-found") return null;
        throw error;
      }
    },
    groups: (username: string) => listCognitoGroups(username, connection),
    async create(email: string, name: string, id: string) {
      const response = await singleAttemptClient.send(
        new AdminCreateUserCommand({
          UserPoolId: userPoolId,
          Username: email,
          MessageAction: "SUPPRESS",
          UserAttributes: [
            { Name: "email", Value: email },
            { Name: "name", Value: name },
            { Name: PROVISIONING_REF, Value: id },
          ],
        }),
        providerDeadline(),
      );
      return responseIdentity(response.User);
    },
    async assign(username: string, role: ProfessionalRole) {
      await singleAttemptClient.send(
        new AdminAddUserToGroupCommand({
          UserPoolId: userPoolId,
          Username: username,
          GroupName: role,
        }),
        providerDeadline(),
      );
    },
    async invite(email: string) {
      const response = await singleAttemptClient.send(
        new AdminCreateUserCommand({
          UserPoolId: userPoolId,
          Username: email,
          MessageAction: "RESEND",
          DesiredDeliveryMediums: ["EMAIL"],
        }),
        providerDeadline(),
      );
      return responseIdentity(response.User);
    },
  };
}

function responseIdentity(
  user:
    | {
        Username?: string;
        Attributes?: { Name?: string; Value?: string }[];
      }
    | undefined,
) {
  const subjects = user?.Attributes?.filter(({ Name }) => Name === "sub") ?? [];
  return {
    username: user?.Username,
    sub: subjects.length === 1 ? subjects[0]?.Value?.toLowerCase() : undefined,
    invalid:
      subjects.length > 1 || (subjects.length === 1 && !subjects[0]?.Value),
  };
}
type ProviderAccount = {
  identity: DirectoryIdentity | null;
  name: string | null;
  email: string | null;
  picture?: string | null;
  emailVerification: DirectoryAccount["emailVerification"];
  enabled: AccountEnablement;
  confirmation: AccountConfirmation;
  createdAt: string | null;
  updatedAt: string | null;
};

function readAttributes(attributes: unknown) {
  const values = new Map<string, string | null>();
  if (!Array.isArray(attributes)) return values;
  const entries: unknown[] = attributes;
  for (const item of entries) {
    if (!item || typeof item !== "object" || !("Name" in item)) continue;
    const name = item.Name;
    const value = "Value" in item ? item.Value : undefined;
    if (
      name !== "sub" &&
      name !== "name" &&
      name !== "email" &&
      name !== "email_verified" &&
      name !== "picture"
    )
      continue;
    values.set(
      name,
      !values.has(name) &&
        typeof value === "string" &&
        value.length <= 320 &&
        value.trim()
        ? value
        : null,
    );
  }
  return values;
}

function projectAccount(
  account: {
    Username?: unknown;
    UserStatus?: unknown;
    Enabled?: unknown;
    UserCreateDate?: unknown;
    UserLastModifiedDate?: unknown;
  },
  attributes: unknown,
): ProviderAccount {
  const values = readAttributes(attributes);
  const identity = directoryIdentity.safeParse({
    sub: values.get("sub"),
    username: account.Username,
  });
  const verification = values.get("email_verified");
  return {
    identity: identity.success ? identity.data : null,
    name: values.get("name") ?? null,
    email: values.get("email") ?? null,
    picture: values.get("picture") ?? null,
    emailVerification:
      verification === "true"
        ? "verified"
        : verification === "false"
          ? "unverified"
          : "unknown",
    enabled:
      account.Enabled === true
        ? "enabled"
        : account.Enabled === false
          ? "suspended"
          : "unavailable",
    confirmation: userStatus.safeParse(account.UserStatus).data ?? "UNKNOWN",
    createdAt: timestamp(account.UserCreateDate),
    updatedAt: timestamp(account.UserLastModifiedDate),
  };
}

function timestamp(value: unknown) {
  return value instanceof Date && Number.isFinite(value.getTime())
    ? value.toISOString()
    : null;
}

export type CognitoFailureCode = ReturnType<typeof failureCode>;

function failureCode(error: unknown) {
  const name = error instanceof Error ? error.name : "";
  switch (name) {
    case "ExpiredToken":
    case "ExpiredTokenException":
    case "CredentialsProviderError":
      return "credentials";
    case "TooManyRequestsException":
    case "LimitExceededException":
    case "ThrottlingException":
      return "throttled";
    case "AccessDeniedException":
    case "AccessDenied":
    case "NotAuthorizedException":
      return "denied";
    case "AbortError":
    case "TimeoutError":
      return "timeout";
    case "InvalidParameterException":
      return "invalid-parameter";
    case "UserNotFoundException":
      return "not-found";
    default:
      return "provider-unavailable";
  }
}

export function getDirectoryCognito() {
  const connection = getCognitoConnection();
  if (!connection) return null;
  return {
    pool: connection.config.userPoolId,
    list: (limit: number, token: string | undefined, signal: AbortSignal) =>
      listAccounts(connection, limit, token, signal),
    findBySubject: (subject: string, signal: AbortSignal) =>
      findAccountIdentity(connection, subject, signal),
    async detail(identity: DirectoryIdentity, signal: AbortSignal) {
      const result = await getAccount(connection, identity, signal);
      return result.status === "identity-mismatch" ||
        result.status === "invalid-identity"
        ? { status: "not-found" as const }
        : result;
    },
    verifyIdentity: (
      identity: z.output<typeof directoryIdentity>,
      signal: AbortSignal,
    ) => getAccount(connection, identity, signal),
    role: (username: string, signal: AbortSignal) =>
      readRole(connection, username, signal),
    suspend: (identity: DirectoryIdentity, signal: AbortSignal) =>
      changeEnablement(connection, identity, false, signal),
    restore: (identity: DirectoryIdentity, signal: AbortSignal) =>
      changeEnablement(connection, identity, true, signal),
  };
}

async function changeEnablement(
  { singleAttemptClient, config }: Connection,
  { username }: DirectoryIdentity,
  enabled: boolean,
  signal: AbortSignal,
) {
  try {
    signal.throwIfAborted();
    const input = { UserPoolId: config.userPoolId, Username: username };
    await singleAttemptClient.send(
      enabled
        ? new AdminEnableUserCommand(input)
        : new AdminDisableUserCommand(input),
      { abortSignal: signal },
    );
    return { status: "accepted" } as const;
  } catch (error) {
    const code = failureCode(error);
    return {
      status:
        code === "timeout" || code === "provider-unavailable"
          ? "ambiguous"
          : "rejected",
      code,
    } as const;
  }
}

async function listAccounts(
  { client, config }: Connection,
  limit: number,
  token: string | undefined,
  signal: AbortSignal,
  filter?: string,
) {
  try {
    signal.throwIfAborted();
    const page = await client.send(
      new ListUsersCommand({
        UserPoolId: config.userPoolId,
        Limit: limit,
        PaginationToken: token,
        ...(filter ? { Filter: filter } : {}),
      }),
      { abortSignal: signal },
    );
    const users = page.Users === undefined ? [] : page.Users;
    if (!Array.isArray(users) || users.length > limit)
      return { status: "unavailable", code: "invalid-response" } as const;
    const next = providerToken.optional().safeParse(page.PaginationToken);
    if (!next.success)
      return { status: "unavailable", code: "invalid-response" } as const;
    return {
      status: "ready",
      accounts: users.map((user) =>
        projectAccount(user ?? {}, user?.Attributes),
      ),
      next: next.data,
    } as const;
  } catch (error) {
    const code = failureCode(error);
    if (token && code === "invalid-parameter")
      return { status: "invalid-cursor" } as const;
    return { status: "unavailable", code } as const;
  }
}

async function findAccountIdentity(
  connection: Connection,
  subject: string,
  signal: AbortSignal,
) {
  const parsed = z.guid().safeParse(subject);
  if (!parsed.success) return { status: "ambiguous" } as const;
  const sub = parsed.data.toLowerCase();
  let token: string | undefined;
  let identity: DirectoryIdentity | undefined;
  const seen = new Set<string>();
  for (let page = 0; page < 4; page++) {
    const result = await listAccounts(
      connection,
      2,
      token,
      signal,
      `sub = "${sub}"`,
    );
    if (result.status !== "ready") return { status: "unavailable" } as const;
    for (const account of result.accounts) {
      if (!account.identity) return { status: "unavailable" } as const;
      if (identity || account.identity.sub !== sub)
        return { status: "ambiguous" } as const;
      identity = account.identity;
    }
    token = result.next;
    if (!token)
      return identity
        ? ({ status: "ready", identity } as const)
        : ({ status: "not-found" } as const);
    if (seen.has(token)) break;
    seen.add(token);
  }
  return { status: "unavailable" } as const;
}

async function getAccount(
  { client, config }: Connection,
  identity: z.output<typeof directoryIdentity>,
  signal: AbortSignal,
) {
  try {
    signal.throwIfAborted();
    const response = await client.send(
      new AdminGetUserCommand({
        UserPoolId: config.userPoolId,
        Username: identity.username,
      }),
      { abortSignal: signal },
    );
    const account = projectAccount(response, response.UserAttributes);
    if (!account.identity) return { status: "invalid-identity" } as const;
    if (
      account.identity.sub !== identity.sub ||
      account.identity.username !== identity.username
    )
      return { status: "identity-mismatch" } as const;
    return { status: "ready", account } as const;
  } catch (error) {
    const code = failureCode(error);
    if (code === "not-found") return { status: "not-found" } as const;
    return { status: "unavailable", code } as const;
  }
}

async function readRole(
  connection: Connection,
  username: string,
  signal: AbortSignal,
): Promise<AccountRole> {
  try {
    const roles = new Set(
      (await listCognitoGroups(username, connection, signal)).filter(
        isApplicationRole,
      ),
    );
    if (roles.size > 1) return "conflicting";
    return roles.values().next().value ?? "missing";
  } catch {
    return "unavailable";
  }
}
