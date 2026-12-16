import { generateKeyPairSync, sign } from "node:crypto";
import { registerHooks } from "node:module";
import { mock } from "node:test";
import {
  AdminAddUserToGroupCommand,
  AdminGetUserCommand,
  AdminListGroupsForUserCommand,
  ConfirmForgotPasswordCommand,
  ForgotPasswordCommand,
  GetUserCommand,
  InitiateAuthCommand,
  RespondToAuthChallengeCommand,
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
/**
 * @param {RespondToAuthChallengeCommand} _command
 * @returns {Promise<Omit<import("@aws-sdk/client-cognito-identity-provider").RespondToAuthChallengeCommandOutput, "$metadata">>}
 */
async function answerChallenge(_command) {
  throw new Error("Unexpected Cognito challenge response");
}
export const respond = mock.fn(answerChallenge);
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
  return {
    UserAttributes: [{ Name: "sub", Value: applicationUser.cognitoSub }],
    Username: "synthetic-user",
  };
}
export const getUser = mock.fn(getCurrentUser);
/** @param {AdminListGroupsForUserCommand} _command
 * @returns {Promise<Pick<import("@aws-sdk/client-cognito-identity-provider").AdminListGroupsForUserCommandOutput, "Groups" | "NextToken">>}
 */
async function readGroups(_command) {
  return { Groups: [{ GroupName: "PATIENT" }] };
}
export const listGroups = mock.fn(readGroups);
/** @param {AdminGetUserCommand} _command
 * @returns {Promise<Omit<import("@aws-sdk/client-cognito-identity-provider").AdminGetUserCommandOutput, "$metadata">>}
 */
async function readProvisioningUser(_command) {
  throw new Error("Unexpected Cognito provisioning user lookup");
}
export const adminGetUser = mock.fn(readProvisioningUser);
/** @param {AdminAddUserToGroupCommand} _command
 * @returns {Promise<object>}
 */
async function assignGroup(_command) {
  throw new Error("Unexpected Cognito group assignment");
}
export const addToGroup = mock.fn(assignGroup);
const provisioned = new Set();
let databaseQueue = Promise.resolve();
export function resetProvisioning() {
  provisioned.clear();
  databaseQueue = Promise.resolve();
  completeProvisioning.mock.restore();
  completeProvisioning.mock.resetCalls();
}
/** @param {string} subject */
async function recordProvisioning(subject) {
  provisioned.add(subject);
}
export const completeProvisioning = mock.fn(recordProvisioning);
/**
 * @template T
 * @param {string} userPoolId
 * @param {string} sub
 * @param {(state: {completed: boolean, hasProfile: boolean}, complete: () => Promise<void>) => Promise<T>} run
 */
export async function withPatientProvisioning(userPoolId, sub, run) {
  const subject = JSON.stringify([userPoolId, sub]);
  const pending = databaseQueue.then(() =>
    run({ completed: provisioned.has(subject), hasProfile: false }, () =>
      completeProvisioning(subject),
    ),
  );
  databaseQueue = pending.then(
    () => {},
    () => {},
  );
  return pending;
}
const connection = {
  challengeClient: {
    send(command) {
      if (command instanceof RespondToAuthChallengeCommand)
        return respond(command);
      throw new Error("Unexpected Cognito challenge command");
    },
  },
  client: {
    send(command) {
      if (command instanceof InitiateAuthCommand) return initiate(command);
      if (command instanceof RevokeTokenCommand) return revoke(command);
      if (command instanceof ForgotPasswordCommand)
        return requestReset(command);
      if (command instanceof ConfirmForgotPasswordCommand)
        return confirmReset(command);
      if (command instanceof GetUserCommand) return getUser(command);
      if (command instanceof AdminListGroupsForUserCommand)
        return listGroups(command);
      if (command instanceof AdminGetUserCommand) return adminGetUser(command);
      if (command instanceof AdminAddUserToGroupCommand)
        return addToGroup(command);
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

/** @satisfies {import("../../users/server/user-repository").ApplicationUser} */
export const applicationUser = {
  id: "9531065a-8046-49eb-be99-69620e979e76",
  cognitoSub: "d7757457-2039-45d6-9094-0148b0320340",
  fullName: "Established Patient Name",
  timezone: "UTC",
};

/** @param {string} sub */
async function lookupUser(sub) {
  return sub === applicationUser.cognitoSub ? applicationUser : undefined;
}

export const findUserByCognitoSub = mock.fn(lookupUser);
export const lockUserByCognitoSub = mock.fn(lookupUser);
/** @type {import("../../users/server/user-repository").UserSynchronizationQueries["createProfile"]} */
async function insertUser(identity) {
  return { ...applicationUser, ...identity };
}
export const createProfile = mock.fn(insertUser);
/** @type {import("../../users/server/user-repository").UserSynchronizationQueries["ensurePatientProfile"]} */
async function insertPatientProfile(_userId) {}
export const ensurePatientProfile = mock.fn(insertPatientProfile);
/** @template T
 * @param {(queries: import("../../users/server/user-repository").UserSynchronizationQueries) => Promise<T>} synchronize
 */
export async function withUserSynchronization(synchronize) {
  return synchronize({
    lockUserByCognitoSub,
    createProfile,
    ensurePatientProfile,
  });
}

/** @param {{ text: string }} _query
 * @param {unknown[]} _params
 * @returns {Promise<{ rows: unknown[] }>}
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

export const refresh = mock.fn();
export const revalidatePath = mock.fn();

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (
      (specifier === "aws-jwt-verify/jwk" &&
        context.parentURL !== import.meta.url) ||
      ["@/db", "@/server/aws/cognito-client", "next/headers"].includes(
        specifier,
      ) ||
      (specifier === "next/cache" &&
        (context.parentURL?.endsWith("/profile-actions.ts") ||
          context.parentURL?.endsWith("/patient-profile-actions.ts"))) ||
      (specifier === "./patient-provisioning-repository" &&
        context.parentURL?.endsWith("/public-patient-provisioning.ts")) ||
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
