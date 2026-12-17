import { pathToFileURL } from "node:url";
import {
  CognitoIdentityProviderClient,
  DescribeUserPoolClientCommand,
  type DescribeUserPoolClientResponse,
  DescribeUserPoolCommand,
  type DescribeUserPoolResponse,
  GetUserPoolMfaConfigCommand,
  type GetUserPoolMfaConfigResponse,
} from "@aws-sdk/client-cognito-identity-provider";

export function summarizeProfileSettings(
  client: DescribeUserPoolClientResponse,
  pool: DescribeUserPoolResponse,
  mfa: GetUserPoolMfaConfigResponse,
) {
  const settings = pool.UserPool;
  return {
    client: {
      readAttributes: client.UserPoolClient?.ReadAttributes ?? null,
      writeAttributes: client.UserPoolClient?.WriteAttributes ?? null,
    },
    pool: {
      requiredAttributes:
        settings?.SchemaAttributes?.flatMap(({ Name, Required }) =>
          Required && Name ? [Name] : [],
        ) ?? null,
      aliases: settings?.AliasAttributes ?? null,
      usernameAttributes: settings?.UsernameAttributes ?? null,
      autoVerifiedAttributes: settings?.AutoVerifiedAttributes ?? null,
      verificationRequiredBeforeUpdate:
        settings?.UserAttributeUpdateSettings
          ?.AttributesRequireVerificationBeforeUpdate ?? null,
      mfa: settings?.MfaConfiguration ?? null,
      recoveryMechanisms:
        settings?.AccountRecoverySetting?.RecoveryMechanisms?.map(
          ({ Name, Priority }) => ({ name: Name, priority: Priority }),
        ) ?? null,
      firstAuthFactors:
        settings?.Policies?.SignInPolicy?.AllowedFirstAuthFactors ?? null,
    },
    mfa: {
      mode: mfa.MfaConfiguration ?? null,
      smsConfigured: mfa.SmsMfaConfiguration != null,
    },
  };
}

async function main() {
  const {
    AWS_REGION: region,
    COGNITO_USER_POOL_ID: userPoolId,
    COGNITO_CLIENT_ID: clientId,
  } = process.env;
  if (!region || !userPoolId?.startsWith(`${region}_`) || !clientId) {
    console.error(
      "Set AWS_REGION, COGNITO_USER_POOL_ID, and COGNITO_CLIENT_ID for the intended Cognito pool.",
    );
    process.exitCode = 1;
    return;
  }

  const client = new CognitoIdentityProviderClient({ region, maxAttempts: 2 });
  try {
    const options = { abortSignal: AbortSignal.timeout(15_000) };
    const [appClient, pool, mfa] = await Promise.all([
      client.send(
        new DescribeUserPoolClientCommand({
          UserPoolId: userPoolId,
          ClientId: clientId,
        }),
        options,
      ),
      client.send(
        new DescribeUserPoolCommand({ UserPoolId: userPoolId }),
        options,
      ),
      client.send(
        new GetUserPoolMfaConfigCommand({ UserPoolId: userPoolId }),
        options,
      ),
    ]);
    console.log(
      JSON.stringify(summarizeProfileSettings(appClient, pool, mfa), null, 2),
    );
  } finally {
    client.destroy();
  }
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  main().catch(() => {
    console.error(
      "Cognito inspection failed. Check your Learner Lab session, pool settings, and permissions for DescribeUserPoolClient, DescribeUserPool, and GetUserPoolMfaConfig.",
    );
    process.exitCode = 1;
  });
}
