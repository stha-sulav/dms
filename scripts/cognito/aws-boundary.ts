import { Sha256 } from "@aws-crypto/sha256-js";
import {
  type CognitoIdentityProviderClient,
  DescribeUserPoolCommand,
} from "@aws-sdk/client-cognito-identity-provider";
import { SignatureV4 } from "@smithy/signature-v4";
import type { Boundary } from "./reconciliation";

export async function readAwsBoundary(
  client: CognitoIdentityProviderClient,
  expected: Boundary,
): Promise<Boundary> {
  const { region, pool, account } = expected;
  const hostname = `sts.${region}.amazonaws.com`;
  const body = "Action=GetCallerIdentity&Version=2011-06-15";
  const signer = new SignatureV4({
    credentials: client.config.credentials,
    region,
    service: "sts",
    sha256: Sha256,
  });
  const request = await signer.sign({
    method: "POST",
    protocol: "https:",
    hostname,
    path: "/",
    body,
    headers: {
      host: hostname,
      "content-type": "application/x-www-form-urlencoded",
    },
  });
  const response = await fetch(`https://${hostname}/`, {
    method: "POST",
    body,
    headers: request.headers,
    redirect: "error",
    signal: AbortSignal.timeout(5_000),
  });
  if (!response.ok) throw new Error("STS identity verification failed.");
  const accounts = [
    ...(await response.text()).matchAll(/<Account>(\d{12})<\/Account>/g),
  ];
  if (accounts.length !== 1 || accounts[0]?.[1] !== account)
    throw new Error("Unexpected AWS caller account.");
  const { UserPool } = await client.send(
    new DescribeUserPoolCommand({ UserPoolId: pool }),
    { abortSignal: AbortSignal.timeout(10_000) },
  );
  if (
    UserPool?.Id !== pool ||
    UserPool?.Arn !==
      `arn:aws:cognito-idp:${region}:${account}:userpool/${pool}`
  )
    throw new Error("Unexpected Cognito pool account or region.");
  return expected;
}
