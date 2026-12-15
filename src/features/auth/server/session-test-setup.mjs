import { generateKeyPairSync, sign } from "node:crypto";
import { registerHooks } from "node:module";
import { mock } from "node:test";
import {
  ConfirmForgotPasswordCommand,
  ForgotPasswordCommand,
  GetUserCommand,
  InitiateAuthCommand,
  RevokeTokenCommand,
} from "@aws-sdk/client-cognito-identity-provider";
import { FetchError } from "aws-jwt-verify/error";
import { SimpleJwksCache as ActualJwksCache } from "aws-jwt-verify/jwk";
import { drizzle } from "drizzle-orm/node-postgres";
import { getCognitoConnection as getRegistrationConnection } from "./registration-test-setup.mjs";

export const config = {
  userPoolId: "us-east-1_SyntheticPool",
  clientId: "syntheticclientid",
  clientSecret: "synthetic-secret",
};
export const issuer = `https://cognito-idp.us-east-1.amazonaws.com/${config.userPoolId}`;
const kid = "synthetic-key";
const { privateKey, publicKey } = generateKeyPairSync("rsa", {
  modulusLength: 2048,
});
const otherKey = generateKeyPairSync("rsa", { modulusLength: 2048 }).privateKey;
const jwk = {
  ...publicKey.export({ format: "jwk" }),
  kid,
  use: "sig",
  alg: "RS256",
};

export const jwksFetch = mock.fn(async (uri) => {
  if (uri !== `${issuer}/.well-known/jwks.json`)
    throw new FetchError(uri, "Unexpected fixture issuer");
  return new TextEncoder().encode(JSON.stringify({ keys: [jwk] })).buffer;
});

export class SimpleJwksCache extends ActualJwksCache {
  constructor() {
    super({ fetcher: { fetch: jwksFetch } });
  }
}

/** @param {Record<string, unknown>} claims */
export function signJwt(claims, useOtherKey = false) {
  const header = Buffer.from(JSON.stringify({ alg: "RS256", kid })).toString(
    "base64url",
  );
  const payload = Buffer.from(JSON.stringify(claims)).toString("base64url");
  const content = `${header}.${payload}`;
  const signature = sign(
    "RSA-SHA256",
    Buffer.from(content),
    useOtherKey ? otherKey : privateKey,
  );
  return `${content}.${signature.toString("base64url")}`;
}

export const initiate = mock.fn(async (_command) => ({}));
export const revoke = mock.fn(async (_command) => ({}));
export const requestReset = mock.fn(async (_command) => ({
  CodeDeliveryDetails: { Destination: "synthetic-private-destination" },
}));
export const confirmReset = mock.fn(async (_command) => ({}));

/**
 * @param {GetUserCommand} _command
 * @returns {Promise<Pick<import("@aws-sdk/client-cognito-identity-provider").GetUserCommandOutput, "UserAttributes" | "Username">>}
 */
async function getCurrentUser(_command) {
  return { UserAttributes: [], Username: "synthetic-user" };
}
export const getUser = mock.fn(getCurrentUser);
const connection = {
  client: {
    send(command) {
      if (command instanceof InitiateAuthCommand) return initiate(command);
      if (command instanceof RevokeTokenCommand) return revoke(command);
      if (command instanceof ForgotPasswordCommand)
        return requestReset(command);
      if (command instanceof ConfirmForgotPasswordCommand)
        return confirmReset(command);
      if (command instanceof GetUserCommand) return getUser(command);
      return getRegistrationConnection().client.send(command);
    },
  },
  config,
};
/** @returns {typeof connection | null} */
function connect() {
  return connection;
}
export const getCognitoConnection = mock.fn(connect);

/** @typedef {Omit<import("next/dist/compiled/@edge-runtime/cookies").ResponseCookie, "name" | "value" | "expires"> & { expires: Date }} CookieOptions */
/** @type {Map<string, { name: string, value: string, options: CookieOptions }>} */
export const cookieJar = new Map();
export const setCookie = mock.fn((name, value, options) => {
  if (options.expires?.getTime() === 0) cookieJar.delete(name);
  else cookieJar.set(name, { name, value, options });
});
export const requestHeaders = new Headers();

/** @type {import("../../users/server/user-repository").ApplicationUser} */
export const applicationUser = {
  id: "9531065a-8046-49eb-be99-69620e979e76",
  cognitoSub: "d7757457-2039-45d6-9094-0148b0320340",
  email: "patient@example.test",
  fullName: "Established Patient Name",
  role: "PATIENT",
  status: "ACTIVE",
  timezone: "UTC",
};

/** @param {string} sub */
async function lookupUser(sub) {
  return sub === applicationUser.cognitoSub ? applicationUser : undefined;
}

export const findUserByCognitoSub = mock.fn(lookupUser);
export const lockUserByCognitoSub = mock.fn(lookupUser);
/** @type {import("../../users/server/user-repository").UserSynchronizationQueries["findEmailOwner"]} */
async function lookupEmailOwner() {
  return undefined;
}
export const findEmailOwner = mock.fn(lookupEmailOwner);
/** @type {import("../../users/server/user-repository").UserSynchronizationQueries["createPublicPatient"]} */
async function insertUser(identity) {
  return { ...applicationUser, ...identity };
}
export const createPublicPatient = mock.fn(insertUser);
/** @type {import("../../users/server/user-repository").UserSynchronizationQueries["updateEmail"]} */
async function changeEmail(sub, email) {
  const user = await lookupUser(sub);
  return user && { ...user, email };
}
export const updateEmail = mock.fn(changeEmail);
/** @template T
 * @param {(queries: import("../../users/server/user-repository").UserSynchronizationQueries) => Promise<T>} synchronize
 */
export async function withUserSynchronization(synchronize) {
  return synchronize({
    lockUserByCognitoSub,
    findEmailOwner,
    createPublicPatient,
    updateEmail,
  });
}

/** @param {{ text: string }} _query
 * @param {unknown[]} _params
 * @returns {Promise<{ rows: unknown[][] }>}
 */
async function rejectUnexpectedQuery(_query, _params) {
  throw new Error("Unexpected query in mocked PostgreSQL driver.");
}
export const queryUsers = mock.fn(rejectUnexpectedQuery);
export const db = drizzle({ client: { query: queryUsers } });

export async function cookies() {
  return {
    get: (/** @type {string} */ name) => cookieJar.get(name),
    set: setCookie,
  };
}

export async function headers() {
  return requestHeaders;
}

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (
      (specifier === "aws-jwt-verify/jwk" &&
        context.parentURL !== import.meta.url) ||
      ["@/db", "@/server/aws/cognito-client", "next/headers"].includes(
        specifier,
      ) ||
      (specifier === "./user-repository" &&
        context.parentURL &&
        /\/users\/server\/user-synchronization\.(ts|js)$/.test(
          context.parentURL,
        ))
    )
      return { url: import.meta.url, shortCircuit: true };
    return nextResolve(specifier, context);
  },
});
