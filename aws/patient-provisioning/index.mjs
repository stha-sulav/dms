import {
  AdminAddUserToGroupCommand,
  AdminListGroupsForUserCommand,
  CognitoIdentityProviderClient,
} from "@aws-sdk/client-cognito-identity-provider";

const COGNITO_TIMEOUT_MS = 3_500;
const cognito = new CognitoIdentityProviderClient({ maxAttempts: 2 });

export function createPatientProvisioner({ client, poolId, clientId }) {
  if (!poolId || !clientId)
    throw new Error("Missing provisioning configuration");

  return async function provision(event) {
    const { triggerSource, userPoolId, callerContext, userName, request } =
      event;
    const attributes = request?.userAttributes;
    if (
      (triggerSource !== "PostConfirmation_ConfirmSignUp" &&
        triggerSource !== "PreAuthentication_Authentication") ||
      userPoolId !== poolId ||
      callerContext?.clientId !== clientId ||
      request?.userNotFound === true ||
      attributes?.["custom:dms_public_signup"] !== "v1" ||
      attributes.email_verified !== "true" ||
      typeof userName !== "string" ||
      !userName
    )
      return event;

    const user = { UserPoolId: poolId, Username: userName };
    const options = { abortSignal: AbortSignal.timeout(COGNITO_TIMEOUT_MS) };
    try {
      let nextToken;
      do {
        const { Groups, NextToken } = await client.send(
          new AdminListGroupsForUserCommand({ ...user, NextToken: nextToken }),
          options,
        );
        if (Groups?.length) return event;
        nextToken = NextToken;
      } while (nextToken);

      await client.send(
        new AdminAddUserToGroupCommand({ ...user, GroupName: "PATIENT" }),
        options,
      );
    } catch {
      // Cognito can relay trigger errors to the client.
      throw new Error("Patient group provisioning is temporarily unavailable");
    }
    return event;
  };
}

export async function handler(event) {
  return createPatientProvisioner({
    client: cognito,
    poolId: process.env.COGNITO_USER_POOL_ID,
    clientId: process.env.COGNITO_CLIENT_ID,
  })(event);
}
