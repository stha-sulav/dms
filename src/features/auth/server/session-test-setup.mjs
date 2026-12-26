import { generateKeyPairSync, sign } from "node:crypto";
import { registerHooks } from "node:module";
import { mock } from "node:test";
import {
  AdminAddUserToGroupCommand,
  AdminCreateUserCommand,
  AdminDisableUserCommand,
  AdminEnableUserCommand,
  AdminGetUserCommand,
  AdminListGroupsForUserCommand,
  ConfirmForgotPasswordCommand,
  ForgotPasswordCommand,
  GetUserAttributeVerificationCodeCommand,
  GetUserCommand,
  InitiateAuthCommand,
  ListUsersCommand,
  RespondToAuthChallengeCommand,
  RevokeTokenCommand,
  UpdateUserAttributesCommand,
  VerifyUserAttributeCommand,
} from "@aws-sdk/client-cognito-identity-provider";
import { CognitoJwtVerifier as ActualCognitoJwtVerifier } from "aws-jwt-verify";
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
// The preload hook and tsx test imports can load this fixture separately.
const fixtureKey = Symbol.for("dms.session-test.signing-key");
globalThis[fixtureKey] ??= generateKeyPairSync("rsa", { modulusLength: 2048 });
const { privateKey, publicKey } = globalThis[fixtureKey];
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

export const CognitoJwtVerifier = {
  create(properties) {
    return ActualCognitoJwtVerifier.create(properties, {
      jwksCache: new SimpleJwksCache(),
    });
  },
};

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
 * @returns {Promise<Omit<import("@aws-sdk/client-cognito-identity-provider").GetUserCommandOutput, "$metadata">>}
 */
async function getCurrentUser(_command) {
  return {
    UserAttributes: [{ Name: "sub", Value: applicationUser.cognitoSub }],
    Username: "synthetic-user",
  };
}
export const getUser = mock.fn(getCurrentUser);
/** @param {UpdateUserAttributesCommand} _command
 * @returns {Promise<Omit<import("@aws-sdk/client-cognito-identity-provider").UpdateUserAttributesCommandOutput, "$metadata">>}
 */
async function updateAttributes(_command) {
  throw new Error("Unexpected profile update");
}
export const updateUserAttributes = mock.fn(updateAttributes);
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
/** @param {AdminDisableUserCommand} _command
 * @returns {Promise<void>}
 */
async function unexpectedDisable(_command) {
  throw new Error("Unexpected Cognito disable request");
}
/** @param {AdminEnableUserCommand} _command
 * @returns {Promise<void>}
 */
async function unexpectedEnable(_command) {
  throw new Error("Unexpected Cognito enable request");
}
export const adminDisableUser = mock.fn(unexpectedDisable);
export const adminEnableUser = mock.fn(unexpectedEnable);
/** @param {ListUsersCommand} _command
 * @returns {Promise<Omit<import("@aws-sdk/client-cognito-identity-provider").ListUsersCommandOutput, "$metadata">>}
 */
async function readDirectory(_command) {
  throw new Error("Unexpected Cognito directory lookup");
}
export const listDirectoryUsers = mock.fn(readDirectory);
/** @param {AdminAddUserToGroupCommand} _command
 * @returns {Promise<object>}
 */
async function assignGroup(_command) {
  throw new Error("Unexpected Cognito group assignment");
}
export const addToGroup = mock.fn(assignGroup);
/**
 * @param {AdminCreateUserCommand} _command
 * @returns {Promise<Omit<import("@aws-sdk/client-cognito-identity-provider").AdminCreateUserCommandOutput, "$metadata">>}
 */
async function createProfessionalUser(_command) {
  throw new Error("Unexpected Cognito account creation");
}
export const createProfessional = mock.fn(createProfessionalUser);
/** @param {GetUserAttributeVerificationCodeCommand} _command */
async function sendCode(_command) {
  throw new Error("Unexpected Cognito email code request");
}
export const requestProfessionalCode = mock.fn(sendCode);
/** @param {VerifyUserAttributeCommand} _command */
async function verifyCode(_command) {
  throw new Error("Unexpected Cognito email verification");
}
export const verifyProfessionalCode = mock.fn(verifyCode);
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
  singleAttemptClient: {
    send(command) {
      if (command instanceof RespondToAuthChallengeCommand)
        return respond(command);
      if (command instanceof AdminDisableUserCommand)
        return adminDisableUser(command);
      if (command instanceof AdminEnableUserCommand)
        return adminEnableUser(command);
      if (command instanceof AdminCreateUserCommand)
        return createProfessional(command);
      if (command instanceof AdminAddUserToGroupCommand)
        return addToGroup(command);
      if (command instanceof UpdateUserAttributesCommand)
        return updateUserAttributes(command);
      if (command instanceof GetUserAttributeVerificationCodeCommand)
        return requestProfessionalCode(command);
      if (command instanceof VerifyUserAttributeCommand)
        return verifyProfessionalCode(command);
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
      if (command instanceof ListUsersCommand)
        return listDirectoryUsers(command);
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
  photoObjectKey: null,
  timezone: "UTC",
};

/**
 * @param {string} sub
 * @returns {Promise<Omit<import("../../users/server/user-repository").ApplicationUser, "photoObjectKey"> & { photoObjectKey?: string | null } | undefined>}
 */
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

export function defaultProvider() {
  return async () => ({
    accessKeyId: "SYNTHETIC_KEY_ID",
    secretAccessKey: "synthetic-s3-signing-key",
    sessionToken: "synthetic-lab-session",
  });
}

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (
      (specifier === "aws-jwt-verify" &&
        context.parentURL?.endsWith("/dms-report-request/patient-authorization.mjs")) ||
      (specifier === "aws-jwt-verify/jwk" &&
        context.parentURL !== import.meta.url) ||
      (specifier === "@aws-sdk/credential-provider-node" &&
        (context.parentURL?.endsWith("/profile-photo-storage.ts") ||
          context.parentURL?.endsWith("/report-api-client.ts") ||
          context.parentURL?.endsWith("/task2-api.ts"))) ||
      ["@/db", "@/server/aws/cognito-client", "next/headers"].includes(
        specifier,
      ) ||
      (specifier === "next/cache" &&
        (context.parentURL?.endsWith("/profile-actions.ts") ||
          context.parentURL?.endsWith("/profile-photo-actions.ts") ||
          context.parentURL?.endsWith("/phone-profile-actions.ts") ||
          context.parentURL?.endsWith("/patient-profile-actions.ts") ||
          context.parentURL?.endsWith("/glucose-actions.ts") ||
          context.parentURL?.endsWith("/meal-actions.ts") ||
          context.parentURL?.endsWith("/exercise-actions.ts") ||
          context.parentURL?.endsWith("/prescription-actions.ts") ||
          context.parentURL?.endsWith("/diet-plan-actions.ts") ||
          context.parentURL?.endsWith("/education-actions.ts") ||
          context.parentURL?.endsWith("/medical-note-actions.ts") ||
          context.parentURL?.endsWith("/notification-actions.ts") ||
          context.parentURL?.endsWith("/adherence-actions.ts") ||
          context.parentURL?.endsWith("/admin-user-actions.ts") ||
          context.parentURL?.endsWith("/assignment-actions.ts") ||
          context.parentURL?.endsWith(
            "/professional-provisioning-actions.ts",
          ))) ||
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
