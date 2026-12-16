import {
  AdminListGroupsForUserCommand,
  type CognitoIdentityProviderClient,
} from "@aws-sdk/client-cognito-identity-provider";

const GROUP_READ_TIMEOUT_MS = 3_000;

export async function listCognitoGroups(
  username: string,
  connection: {
    client: CognitoIdentityProviderClient;
    config: { userPoolId: string };
  },
  signal?: AbortSignal,
): Promise<string[]> {
  const { client, config } = connection;
  const timeout = AbortSignal.timeout(GROUP_READ_TIMEOUT_MS);
  const options = {
    abortSignal: signal ? AbortSignal.any([signal, timeout]) : timeout,
  };
  const groups: string[] = [];
  const seenTokens = new Set<string>();
  let nextToken: string | undefined;
  do {
    options.abortSignal.throwIfAborted();
    const page = await client.send(
      new AdminListGroupsForUserCommand({
        UserPoolId: config.userPoolId,
        Username: username,
        NextToken: nextToken,
      }),
      options,
    );
    if (!Array.isArray(page.Groups)) throw new Error("Invalid Cognito groups");
    for (const { GroupName } of page.Groups) {
      if (typeof GroupName !== "string" || !GroupName)
        throw new Error("Invalid Cognito group");
      groups.push(GroupName);
    }
    nextToken = page.NextToken;
    if (nextToken !== undefined && typeof nextToken !== "string")
      throw new Error("Invalid Cognito pagination");
    if (nextToken) {
      if (seenTokens.has(nextToken))
        throw new Error("Invalid Cognito pagination");
      seenTokens.add(nextToken);
    }
  } while (nextToken);
  return groups;
}
