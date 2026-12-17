import "server-only";

import { CognitoJwtVerifier } from "aws-jwt-verify";
import {
  FetchError,
  JwtBaseError,
  JwtExpiredError,
  ParameterValidationError,
  WaitPeriodNotYetEndedJwkError,
} from "aws-jwt-verify/error";
import { SimpleJwksCache } from "aws-jwt-verify/jwk";
import { z } from "zod";
import { readCognitoConfig } from "@/server/config/cognito-config";

export type AuthenticatedIdentity = {
  sub: string;
  email: string;
  emailVerified: true;
  name?: string;
  birthdate?: string;
};

export type VerifiedTokens = {
  status: "verified";
  identity: AuthenticatedIdentity;
  username: string;
  groups: unknown;
  canCheckSession: boolean;
  accessExpiresAt: number;
  idExpiresAt: number;
};

export type UnverifiedEmailTokens = Omit<
  VerifiedTokens,
  "status" | "identity"
> & {
  status: "professional-email-candidate";
  identity: Omit<AuthenticatedIdentity, "emailVerified"> & {
    emailVerified: false;
  };
};

type VerificationFailure = {
  status: "invalid" | "expired" | "unverified-email" | "unavailable";
};

const requiredClaims = z.object({
  sub: z
    .string()
    .min(1)
    .max(255)
    .refine((sub) => sub === sub.trim()),
  exp: z.int().positive(),
});
const verifiedEmailSchema = z.email().max(255);
const usernameSchema = z.string().min(1).max(128);

export function createCognitoTokenVerifier(
  config: { userPoolId: string; clientId: string },
  jwksCache = new SimpleJwksCache(),
) {
  const accessVerifier = CognitoJwtVerifier.create(
    { ...config, tokenUse: "access", includeRawJwtInErrors: true },
    { jwksCache },
  );
  const idVerifier = CognitoJwtVerifier.create(
    { ...config, tokenUse: "id", includeRawJwtInErrors: true },
    { jwksCache },
  );

  return async function verify(
    accessToken: string,
    idToken: string,
    allowProfessionalEmailCandidate = false,
  ): Promise<VerifiedTokens | VerificationFailure | UnverifiedEmailTokens> {
    const results = await Promise.allSettled([
      accessVerifier.verify(accessToken),
      idVerifier.verify(idToken),
    ]);
    const failures = results.flatMap((result, index) => {
      if (result.status === "fulfilled") return [];
      const error: unknown = result.reason;
      if (error instanceof JwtExpiredError) {
        // The verifier checks expiry before token use and app client, after signature.
        const payload = error.rawJwt?.payload;
        const claims = requiredClaims.safeParse(payload);
        const isAccess = index === 0;
        if (
          !claims.success ||
          payload?.token_use !== (isAccess ? "access" : "id") ||
          (isAccess ? payload.client_id : payload.aud) !== config.clientId ||
          (payload.nbf !== undefined && payload.nbf > Date.now() / 1000)
        )
          return ["invalid"];
        return ["expired"];
      }
      if (
        error instanceof FetchError ||
        error instanceof WaitPeriodNotYetEndedJwkError ||
        !(error instanceof JwtBaseError)
      )
        return ["unavailable"];
      return ["invalid"];
    });
    if (failures.includes("invalid")) return { status: "invalid" };
    if (failures.includes("unavailable")) return { status: "unavailable" };
    const [accessResult, idResult] = results;
    if (accessResult.status !== "fulfilled" || idResult.status !== "fulfilled")
      return { status: "expired" };

    const access = requiredClaims.safeParse(accessResult.value);
    const id = requiredClaims.safeParse(idResult.value);
    const username = usernameSchema.safeParse(accessResult.value.username);
    if (
      !access.success ||
      !id.success ||
      !username.success ||
      access.data.sub !== id.data.sub
    )
      return { status: "invalid" };

    const {
      email,
      email_verified: emailVerified,
      name,
      birthdate,
    } = idResult.value;
    const verifiedEmail = verifiedEmailSchema.safeParse(email);
    const common = {
      username: username.data,
      groups: accessResult.value["cognito:groups"],
      canCheckSession:
        accessResult.value.scope
          ?.split(" ")
          .includes("aws.cognito.signin.user.admin") ?? false,
      accessExpiresAt: access.data.exp,
      idExpiresAt: id.data.exp,
    };
    if (
      (emailVerified === false || emailVerified === undefined) &&
      allowProfessionalEmailCandidate &&
      verifiedEmail.success &&
      idResult.value["cognito:username"] === username.data
    ) {
      return {
        ...common,
        status: "professional-email-candidate",
        identity: {
          sub: id.data.sub,
          email: verifiedEmail.data,
          emailVerified: false,
        },
      };
    }
    if (emailVerified !== true || !verifiedEmail.success)
      return { status: "unverified-email" };

    return {
      status: "verified",
      ...common,
      identity: {
        sub: id.data.sub,
        email: verifiedEmail.data,
        emailVerified,
        ...(typeof name === "string" && name.trim() ? { name } : {}),
        ...(typeof birthdate === "string" ? { birthdate } : {}),
      },
    };
  };
}

let verifier: ReturnType<typeof createCognitoTokenVerifier> | undefined;

export async function verifyCognitoTokens(
  accessToken: string,
  idToken: string,
  allowProfessionalEmailCandidate = false,
) {
  if (!verifier) {
    const config = readCognitoConfig();
    if (!config) return { status: "unavailable" } as const;
    try {
      verifier = createCognitoTokenVerifier({
        userPoolId: config.userPoolId,
        clientId: config.clientId,
      });
    } catch (error) {
      if (!(error instanceof ParameterValidationError)) throw error;
      return { status: "unavailable" } as const;
    }
  }
  return verifier(accessToken, idToken, allowProfessionalEmailCandidate);
}
