import { CognitoJwtVerifier } from "aws-jwt-verify";
import {
  FetchError,
  JwtBaseError,
  WaitPeriodNotYetEndedJwkError,
} from "aws-jwt-verify/error";
import { isCognitoSubject } from "../report-ownership.mjs";

const roles = new Set(["PATIENT", "DOCTOR", "NUTRITIONIST", "ADMIN"]);
let cachedVerifier;

export async function verifyPatientSubject(token, settings) {
  const { COGNITO_USER_POOL_ID: userPoolId, COGNITO_CLIENT_ID: clientId } =
    settings;
  if (
    !/^us-east-1_[A-Za-z0-9]+$/.test(userPoolId ?? "") ||
    !/^[a-z0-9]{1,128}$/.test(clientId ?? "")
  )
    return { code: "configuration_invalid", unavailable: true };
  if (token === undefined || token === "") return { code: "token_missing" };
  if (
    typeof token !== "string" ||
    token.length > 8192 ||
    !/^[\w-]+\.[\w-]+\.[\w-]+$/.test(token)
  )
    return { code: "token_shape_invalid" };
  if (
    cachedVerifier?.userPoolId !== userPoolId ||
    cachedVerifier.clientId !== clientId
  ) {
    const verifier = CognitoJwtVerifier.create({
      userPoolId,
      clientId,
      tokenUse: "access",
    });
    cachedVerifier = { userPoolId, clientId, verifier };
  }
  let claims;
  try {
    claims = await cachedVerifier.verifier.verify(token);
  } catch (error) {
    if (
      error instanceof FetchError ||
      error instanceof WaitPeriodNotYetEndedJwkError
    )
      return { code: "jwks_unavailable", unavailable: true };
    if (!(error instanceof JwtBaseError))
      return { code: "token_verification_unavailable", unavailable: true };
    return { code: "token_verification_failed" };
  }
  const groups = claims["cognito:groups"];
  if (
    !isCognitoSubject(claims.sub) ||
    !Number.isSafeInteger(claims.exp) ||
    !Array.isArray(groups) ||
    groups.some((group) => typeof group !== "string")
  )
    return { code: "claims_rejected" };
  const recognized = new Set(groups.filter((group) => roles.has(group)));
  return recognized.size === 1 && recognized.has("PATIENT")
    ? { subject: claims.sub }
    : { code: "claims_rejected" };
}
