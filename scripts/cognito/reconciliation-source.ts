import {
  AdminAddUserToGroupCommand,
  AdminDisableUserCommand,
  AdminGetUserCommand,
  CognitoIdentityProviderClient,
  ListUsersCommand,
  UserNotFoundException,
} from "@aws-sdk/client-cognito-identity-provider";
import { pool } from "@/db";
import { listCognitoGroups } from "../../src/features/auth/server/cognito-groups";
import { readAwsBoundary } from "./aws-boundary";
import type {
  Account,
  Boundary,
  ListedIdentity,
  ReconciliationSource,
} from "./reconciliation";

const accountColumns = `SELECT id, cognito_sub AS sub,
  to_jsonb(u)->>'role' AS role, to_jsonb(u)->>'status' AS status FROM users AS u`;
const options = () => ({ abortSignal: AbortSignal.timeout(10_000) });

function subject(attributes: { Name?: string; Value?: string }[] = []) {
  const subjects = attributes.filter(({ Name }) => Name === "sub");
  return subjects.length === 1 ? subjects[0]?.Value : undefined;
}

export async function createSource(
  expected: Boundary,
): Promise<ReconciliationSource> {
  const config = {
    region: expected.region,
    maxAttempts: 3,
    retryMode: "standard" as const,
  };
  const provider = new CognitoIdentityProviderClient(config);
  const credentials = await provider.config.credentials();
  provider.destroy();
  const client = new CognitoIdentityProviderClient({ ...config, credentials });
  const connection = { client, config: { userPoolId: expected.pool } };
  const target = (Username: string) => ({
    UserPoolId: expected.pool,
    Username,
  });
  return {
    boundary: () => readAwsBoundary(client, expected),
    async accounts() {
      return (await pool.query<Account>(`${accountColumns} ORDER BY id`)).rows;
    },
    async account(id) {
      return (
        await pool.query<Account>(`${accountColumns} WHERE id = $1`, [id])
      ).rows[0];
    },
    identities: () => listPoolIdentities(client, expected.pool),
    async identity(username) {
      try {
        const user = await client.send(
          new AdminGetUserCommand(target(username)),
          options(),
        );
        const sub = subject(user.UserAttributes);
        if (
          user.Username !== username ||
          !sub ||
          typeof user.Enabled !== "boolean" ||
          !user.UserStatus
        )
          return undefined;
        const groups = await listCognitoGroups(username, connection);
        return {
          username,
          sub,
          enabled: user.Enabled,
          confirmation: user.UserStatus,
          groups,
        };
      } catch (error) {
        if (error instanceof UserNotFoundException) return undefined;
        throw error;
      }
    },
    async disable(username) {
      await client.send(
        new AdminDisableUserCommand(target(username)),
        options(),
      );
    },
    async grant(username, role) {
      await client.send(
        new AdminAddUserToGroupCommand({
          ...target(username),
          GroupName: role,
        }),
        options(),
      );
    },
  };
}

export async function listPoolIdentities(
  client: CognitoIdentityProviderClient,
  poolId: string,
) {
  const identities: ListedIdentity[] = [];
  const seen = new Set<string>();
  let token: string | undefined;
  do {
    const page = await client.send(
      new ListUsersCommand({
        UserPoolId: poolId,
        PaginationToken: token,
        Limit: 60,
      }),
      options(),
    );
    if (!Array.isArray(page.Users))
      throw new Error("Invalid Cognito user inventory.");
    for (const user of page.Users)
      identities.push({
        username: user.Username,
        sub: subject(user.Attributes),
        confirmation: user.UserStatus,
      });
    token = page.PaginationToken;
    if (token) {
      if (seen.has(token))
        throw new Error("Repeated Cognito pagination token.");
      seen.add(token);
    }
  } while (token);
  return identities;
}
