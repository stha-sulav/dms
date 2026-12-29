const roles = new Set(["ADMIN", "PATIENT", "DOCTOR", "NUTRITIONIST"]);
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

function attribute(attributes, name) {
  const matches = attributes?.filter(({ Name }) => Name === name);
  return matches?.length === 1 ? matches[0].Value : undefined;
}

export function useCognitoRecipients(send, commands, userPoolId) {
  const {
    AdminGetUserCommand,
    AdminListGroupsForUserCommand,
    ListUsersCommand,
  } = commands;

  async function* pages(Command, input, tokenKey) {
    const seen = new Set();
    let token;
    do {
      const result = await send(
        new Command({
          UserPoolId: userPoolId,
          ...input,
          ...(token && { [tokenKey]: token }),
        }),
      );
      yield result;
      token = result[tokenKey];
      if (token && seen.has(token)) throw new Error("Repeated Cognito cursor");
      seen.add(token);
    } while (token);
  }

  async function eligible(username, sub, role, lookupBySubject = false) {
    let account;
    try {
      account = await send(
        new AdminGetUserCommand({ UserPoolId: userPoolId, Username: username }),
      );
    } catch (error) {
      if (!lookupBySubject && error?.name === "UserNotFoundException")
        return false;
      throw error;
    }
    if (
      !account.Username ||
      (!lookupBySubject && account.Username !== username) ||
      attribute(account.UserAttributes, "sub") !== sub
    )
      throw new Error("Unconfirmed Cognito account binding");
    if (
      account.Enabled !== true ||
      account.UserStatus !== "CONFIRMED" ||
      attribute(account.UserAttributes, "email_verified") !== "true"
    )
      return false;
    const current = new Set();
    for await (const { Groups } of pages(
      AdminListGroupsForUserCommand,
      { Username: account.Username },
      "NextToken",
    )) {
      for (const { GroupName } of Groups ?? [])
        if (roles.has(GroupName)) current.add(GroupName);
    }
    return current.size === 1 && current.has(role);
  }

  return {
    async admin(sub) {
      if (!uuid.test(sub)) throw new Error("Invalid linked Cognito subject");
      return eligible(sub, sub, "ADMIN", true);
    },
    async careParty(sub, role) {
      if (!uuid.test(sub)) return false;
      const usernames = new Set();
      for await (const { Users } of pages(
        ListUsersCommand,
        { Filter: `sub = "${sub}"` },
        "PaginationToken",
      )) {
        for (const user of Users ?? []) {
          if (
            typeof user.Username === "string" &&
            attribute(user.Attributes, "sub") === sub
          )
            usernames.add(user.Username);
        }
      }
      if (usernames.size !== 1)
        throw new Error("Unconfirmed recipient mapping");
      return eligible([...usernames][0], sub, role);
    },
  };
}
