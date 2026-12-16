import "server-only";

import { CognitoIdentityProviderClient } from "@aws-sdk/client-cognito-identity-provider";
import { readCognitoConfig } from "@/server/config/cognito-config";

let connection:
  | {
      client: CognitoIdentityProviderClient;
      singleAttemptClient: CognitoIdentityProviderClient;
      config: NonNullable<ReturnType<typeof readCognitoConfig>>;
    }
  | undefined;

export function getCognitoConnection() {
  if (connection) return connection;

  const config = readCognitoConfig();
  if (!config) return null;

  connection = {
    config,
    singleAttemptClient: new CognitoIdentityProviderClient({
      region: config.region,
      maxAttempts: 1,
    }),
    client: new CognitoIdentityProviderClient({
      region: config.region,
      maxAttempts: 3,
      retryMode: "standard",
    }),
  };
  return connection;
}
