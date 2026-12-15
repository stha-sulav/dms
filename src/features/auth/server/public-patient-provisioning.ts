import "server-only";

import {
  AdminAddUserToGroupCommand,
  AdminGetUserCommand,
  type AttributeType,
  UserNotFoundException,
} from "@aws-sdk/client-cognito-identity-provider";
import type { LoginInput } from "@/features/auth/schemas/login-schema";
import { isApplicationRole } from "@/features/authorization/role-policy";
import { verifyCognitoTokens } from "@/server/auth/cognito-tokens";
import { getCognitoConnection } from "@/server/aws/cognito-client";
import { getAcceptedCognitoUser } from "./cognito-access";
import {
  authenticateWithPassword,
  revokeCognitoToken,
} from "./cognito-authentication";
import { listCognitoGroups } from "./cognito-groups";
import { confirmRegistration } from "./email-verification";
import {
  logProvisioningError,
  logProvisioningFailure,
} from "./patient-provisioning-diagnostics";
import { withPatientProvisioning } from "./patient-provisioning-repository";

export const PUBLIC_SIGNUP_ATTRIBUTE = {
  Name: "custom:dms_public_signup",
  Value: "v1",
} as const;

const PROVISIONING_TIMEOUT_MS = 3_000;

type Connection = NonNullable<ReturnType<typeof getCognitoConnection>>;
type SignupIdentity = { sub: string; username: string; email: string };
type ProvisioningResult = "ready" | "support" | "unavailable";
const SUBJECT =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

function attribute(attributes: AttributeType[] = [], name: string) {
  const matches = attributes.filter(({ Name }) => Name === name);
  return matches.length === 1 ? matches[0]?.Value : undefined;
}

function isPublicSignup(attributes?: AttributeType[]) {
  return (
    attribute(attributes, PUBLIC_SIGNUP_ATTRIBUTE.Name) ===
    PUBLIC_SIGNUP_ATTRIBUTE.Value
  );
}

function requestOptions() {
  return { abortSignal: AbortSignal.timeout(PROVISIONING_TIMEOUT_MS) };
}

function adminUser(connection: Connection, username: string) {
  return connection.client.send(
    new AdminGetUserCommand({
      UserPoolId: connection.config.userPoolId,
      Username: username,
    }),
    requestOptions(),
  );
}

async function provisionPublicPatient(
  connection: Connection,
  identity: SignupIdentity,
): Promise<ProvisioningResult> {
  let stage: string | undefined;
  try {
    const { client, config } = connection;
    const { sub, username, email } = identity;
    if (!SUBJECT.test(sub)) return "support";
    const enabledRegistration = async (stage: string) => {
      const user = await adminUser(connection, username);
      if (
        user.Username !== username ||
        user.Enabled !== true ||
        user.UserStatus !== "CONFIRMED" ||
        attribute(user.UserAttributes, "sub") !== sub ||
        attribute(user.UserAttributes, "email") !== email ||
        attribute(user.UserAttributes, "email_verified") !== "true"
      ) {
        logProvisioningFailure(stage, "INELIGIBLE_IDENTITY");
        return false;
      }
      if (!isPublicSignup(user.UserAttributes)) {
        logProvisioningFailure(stage, "INVALID_SIGNUP_MARKER");
        return false;
      }
      return true;
    };
    const readRoles = async () =>
      new Set(
        (await listCognitoGroups(username, connection)).filter(
          isApplicationRole,
        ),
      );

    return await withPatientProvisioning(
      config.userPoolId,
      sub,
      async ({ completed, hasProfile }, complete) => {
        stage = "pre-assignment-admin-get-user";
        const isEligible = await enabledRegistration(stage);
        stage = undefined;
        if (!isEligible) return "support";
        stage = "pre-assignment-admin-list-groups";
        const roles = await readRoles();
        stage = undefined;
        if (roles.size && (roles.size !== 1 || !roles.has("PATIENT"))) {
          logProvisioningFailure(
            "pre-assignment-admin-list-groups",
            "ROLE_CONFLICT",
          );
          return "support";
        }
        if (completed) {
          if (roles.has("PATIENT")) return "ready";
          logProvisioningFailure(
            "pre-assignment-admin-list-groups",
            "COMPLETED_WITHOUT_PATIENT_GROUP",
          );
          return "support";
        }
        if (hasProfile && roles.size === 0) {
          logProvisioningFailure(
            "pre-assignment-admin-list-groups",
            "PROFILE_WITHOUT_PATIENT_GROUP",
          );
          return "support";
        }
        if (roles.size === 0) {
          try {
            await client.send(
              new AdminAddUserToGroupCommand({
                UserPoolId: config.userPoolId,
                Username: username,
                GroupName: "PATIENT",
              }),
              requestOptions(),
            );
          } catch (error) {
            logProvisioningError("admin-add-user-to-group", error);
            // A timeout can hide a successful write. Always check membership.
          }
        }
        stage = "post-assignment-admin-list-groups";
        const current = await readRoles();
        stage = "post-assignment-admin-get-user";
        const isStillEligible = await enabledRegistration(stage);
        stage = undefined;
        if (!isStillEligible) return "support";
        if (current.size && (current.size !== 1 || !current.has("PATIENT"))) {
          logProvisioningFailure(
            "post-assignment-admin-list-groups",
            "ROLE_CONFLICT",
          );
          return "support";
        }
        if (!current.has("PATIENT")) {
          logProvisioningFailure(
            "post-assignment-admin-list-groups",
            "PATIENT_GROUP_MISSING",
          );
          return "unavailable";
        }
        await complete();
        return "ready";
      },
    );
  } catch (error) {
    if (stage) logProvisioningError(stage, error);
    if (error instanceof UserNotFoundException) return "support";
    return "unavailable";
  }
}

export async function provisionConfirmedPublicSignup(
  email: string,
  sub: string,
) {
  if (!SUBJECT.test(sub)) return "support";
  try {
    const connection = getCognitoConnection();
    if (!connection) return "unavailable";
    const user = await adminUser(connection, sub);
    if (!user.Username || attribute(user.UserAttributes, "sub") !== sub)
      return "support";
    return await provisionPublicPatient(connection, {
      sub,
      email,
      username: user.Username,
    });
  } catch (error) {
    logProvisioningError("confirmed-signup-admin-get-user", error);
    return "unavailable";
  }
}

export async function confirmAndProvisionPublicPatient(
  input: Parameters<typeof confirmRegistration>[0],
) {
  const connection = getCognitoConnection();
  if (!connection) return "unavailable";
  let identity: SignupIdentity | undefined;
  let lookupFailure: { error: unknown } | undefined;
  try {
    const user = await adminUser(connection, input.email);
    const sub = attribute(user.UserAttributes, "sub");
    if (
      user.Username &&
      sub &&
      SUBJECT.test(sub) &&
      attribute(user.UserAttributes, "email") === input.email
    ) {
      identity = { sub, username: user.Username, email: input.email };
    }
  } catch (error) {
    lookupFailure = { error };
    // Let Cognito validate the code and use the same response for unknown accounts.
  }
  const result = await confirmRegistration(
    input,
    () => connection,
    identity?.username,
  );
  if (result !== "verified") return result;
  if (!identity) {
    const stage = "pre-confirmation-admin-get-user";
    if (lookupFailure) logProvisioningError(stage, lookupFailure.error);
    else logProvisioningFailure(stage, "INELIGIBLE_IDENTITY");
    return "setup-retry";
  }
  const provisioning = await provisionPublicPatient(connection, identity);
  if (provisioning === "ready") return "verified";
  return provisioning === "support" ? "setup-support" : "setup-retry";
}

export async function retryPublicPatientProvisioning(
  credentials: LoginInput,
): Promise<ProvisioningResult> {
  const connection = getCognitoConnection();
  if (!connection) return "unavailable";
  const outcome = await authenticateWithPassword(credentials);
  if (outcome.status !== "authenticated") {
    return outcome.status === "unavailable" || outcome.status === "rate-limited"
      ? "unavailable"
      : "support";
  }
  const { accessToken, idToken, refreshToken } = outcome.tokens;
  try {
    const verified = await verifyCognitoTokens(accessToken, idToken);
    if (verified.status !== "verified")
      return verified.status === "unavailable" ? "unavailable" : "support";
    if (verified.identity.email !== credentials.email) return "support";
    if (
      verified.groups !== undefined &&
      (!Array.isArray(verified.groups) ||
        verified.groups.some(
          (group) =>
            typeof group !== "string" ||
            (isApplicationRole(group) && group !== "PATIENT"),
        ))
    )
      return "support";
    const accepted = await getAcceptedCognitoUser(verified, accessToken);
    if (accepted.status !== "accepted")
      return accepted.status === "unavailable" ? "unavailable" : "support";
    if (!isPublicSignup(accepted.attributes)) {
      logProvisioningFailure("retry-get-user", "INVALID_SIGNUP_MARKER");
      return "support";
    }
    return await provisionPublicPatient(connection, {
      username: verified.username,
      sub: verified.identity.sub,
      email: verified.identity.email,
    });
  } finally {
    await revokeCognitoToken(refreshToken);
  }
}
