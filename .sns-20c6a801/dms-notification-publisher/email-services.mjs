import {
  isCognitoSubject,
  VERIFY_REPORT_OWNERSHIP,
} from "../report-ownership.mjs";
import { createEmailEnrollment } from "./email-enrollment.mjs";

const table = "dms-report-requests";
export const emailRequestTimeoutMs = 3000;
const ownershipTimeoutMs = 8000;
export const emailIdentityBudgetMs = ownershipTimeoutMs;
const roles = new Set(["PATIENT", "DOCTOR", "NUTRITIONIST", "ADMIN"]);
let cachedVerifier;

function onlyPatient(groups) {
  if (
    !Array.isArray(groups) ||
    groups.some((group) => typeof group !== "string")
  )
    return false;
  const recognized = new Set(groups.filter((group) => roles.has(group)));
  return recognized.size === 1 && recognized.has("PATIENT");
}

export function createEmailIdentity(cognito, owns, verify) {
  async function current(subject, username, patientId) {
    if (
      !isCognitoSubject(subject) ||
      typeof username !== "string" ||
      !username ||
      username.length > 128
    )
      return undefined;
    const [user, groups, owned] = await Promise.all([
      cognito.user(username),
      cognito.groups(username),
      owns(subject, patientId),
    ]);
    const attribute = (name) => {
      const values = user?.UserAttributes?.filter(({ Name }) => Name === name);
      return values?.length === 1 ? values[0].Value : undefined;
    };
    if (
      owned !== true ||
      user?.Enabled !== true ||
      user.Username !== username ||
      attribute("sub") !== subject ||
      groups.NextToken ||
      !onlyPatient(groups.Groups?.map(({ GroupName }) => GroupName))
    )
      return undefined;
    const email = attribute("email");
    return {
      subject,
      username,
      email:
        attribute("email_verified") === "true" &&
        typeof email === "string" &&
        email.length <= 320 &&
        /^[^\s@]+@[^\s@]+$/.test(email)
          ? email
          : undefined,
    };
  }
  return {
    current,
    async authenticate(token, patientId) {
      if (
        typeof token !== "string" ||
        token.length > 8192 ||
        !/^[\w-]+\.[\w-]+\.[\w-]+$/.test(token)
      )
        return undefined;
      const claims = await verify(token);
      if (!claims || !onlyPatient(claims["cognito:groups"])) return undefined;
      return current(claims.sub, claims.username, patientId);
    },
  };
}

export async function createEmailServices(region, account, env) {
  const pool = env.COGNITO_USER_POOL_ID;
  const client = env.COGNITO_CLIENT_ID;
  const exportArn = env.REPORT_EMAIL_OWNERSHIP_LAMBDA_ARN;
  const exportPrefix = `arn:aws:lambda:${region}:${account}:function:dms-report-export`;
  if (
    !pool?.startsWith(`${region}_`) ||
    !/^[\w-]+$/.test(pool) ||
    !/^[a-z0-9]{1,128}$/.test(client ?? "") ||
    !(
      exportArn === exportPrefix ||
      (exportArn?.startsWith(`${exportPrefix}:`) &&
        /^[\w-]+$/.test(exportArn.slice(exportPrefix.length + 1)))
    )
  )
    throw new Error("Invalid report email service configuration");

  const [
    { CognitoJwtVerifier },
    { FetchError, JwtBaseError, WaitPeriodNotYetEndedJwkError },
    { DynamoDBClient, GetItemCommand, UpdateItemCommand, ScanCommand },
    {
      SNSClient,
      ListSubscriptionsByTopicCommand,
      PublishCommand,
      GetTopicAttributesCommand,
      CreateTopicCommand,
      SubscribeCommand,
    },
    {
      CognitoIdentityProviderClient,
      AdminGetUserCommand,
      AdminListGroupsForUserCommand,
    },
    { LambdaClient, InvokeCommand },
  ] = await Promise.all([
    import("aws-jwt-verify"),
    import("aws-jwt-verify/error"),
    import("@aws-sdk/client-dynamodb"),
    import("@aws-sdk/client-sns"),
    import("@aws-sdk/client-cognito-identity-provider"),
    import("@aws-sdk/client-lambda"),
  ]);
  const options = { region, maxAttempts: 1 };
  const dynamo = new DynamoDBClient(options);
  const snsClient = new SNSClient(options);
  const cognitoClient = new CognitoIdentityProviderClient(options);
  const lambda = new LambdaClient(options);
  const send = (service, command, timeout = emailRequestTimeoutMs) =>
    service.send(command, { abortSignal: AbortSignal.timeout(timeout) });
  const store = {
    get: async (Key) =>
      (
        await send(
          dynamo,
          new GetItemCommand({ TableName: table, Key, ConsistentRead: true }),
        )
      ).Item,
    update: (Key, changes) =>
      send(
        dynamo,
        new UpdateItemCommand({ TableName: table, Key, ...changes }),
      ),
    scan: (input) =>
      send(dynamo, new ScanCommand({ TableName: table, ...input })),
  };
  const topicPrefix = `arn:aws:sns:${region}:${account}:dms-report-email-auto-`;
  const sns = {
    subscriptions: (TopicArn) =>
      send(snsClient, new ListSubscriptionsByTopicCommand({ TopicArn })),
    publish: (input) => send(snsClient, new PublishCommand(input)),
    subscribe: (TopicArn, Endpoint) =>
      send(
        snsClient,
        new SubscribeCommand({ TopicArn, Protocol: "email", Endpoint }),
      ),
    async ensureTopic(TopicArn) {
      let attributes;
      try {
        ({ Attributes: attributes } = await send(
          snsClient,
          new GetTopicAttributesCommand({ TopicArn }),
        ));
      } catch (error) {
        if (error.name !== "NotFoundException" && error.name !== "NotFound")
          throw error;
        const { TopicArn: created } = await send(
          snsClient,
          new CreateTopicCommand({ Name: TopicArn.split(":").at(-1) }),
        );
        if (created !== TopicArn) throw new Error("Unexpected email topic");
        return;
      }
      if (attributes?.TopicArn !== TopicArn || attributes.FifoTopic === "true")
        throw new Error("Unexpected email topic");
    },
  };
  const identity = createEmailIdentity(
    {
      async user(Username) {
        try {
          return await send(
            cognitoClient,
            new AdminGetUserCommand({ Username, UserPoolId: pool }),
          );
        } catch (error) {
          if (error.name === "UserNotFoundException") return undefined;
          throw error;
        }
      },
      groups: (Username) =>
        send(
          cognitoClient,
          new AdminListGroupsForUserCommand({
            Username,
            UserPoolId: pool,
            Limit: 60,
          }),
        ).catch((error) => {
          if (error.name === "UserNotFoundException") return {};
          throw error;
        }),
    },
    async (subject, patientId) => {
      const result = await send(
        lambda,
        new InvokeCommand({
          FunctionName: exportArn,
          InvocationType: "RequestResponse",
          Payload: Buffer.from(
            JSON.stringify({
              operation: VERIFY_REPORT_OWNERSHIP,
              subject,
              patientId,
            }),
          ),
        }),
        ownershipTimeoutMs,
      );
      if (
        result.StatusCode !== 200 ||
        result.FunctionError ||
        !(result.Payload instanceof Uint8Array)
      )
        throw new Error("Report ownership unavailable");
      const value = Buffer.from(result.Payload).toString("utf8");
      if (value !== "true" && value !== "false")
        throw new Error("Invalid ownership response");
      return value === "true";
    },
    async (token) => {
      if (cachedVerifier?.pool !== pool || cachedVerifier.client !== client) {
        cachedVerifier = {
          pool,
          client,
          verifier: CognitoJwtVerifier.create({
            userPoolId: pool,
            clientId: client,
            tokenUse: "access",
          }),
        };
      }
      try {
        return await cachedVerifier.verifier.verify(token);
      } catch (error) {
        if (
          error instanceof FetchError ||
          error instanceof WaitPeriodNotYetEndedJwkError
        )
          throw error;
        if (error instanceof JwtBaseError) return undefined;
        throw error;
      }
    },
  );
  const enrollment = createEmailEnrollment(store, sns, identity, topicPrefix);
  return {
    store,
    sns,
    identity,
    enrollment,
    close() {
      dynamo.destroy();
      snsClient.destroy();
      cognitoClient.destroy();
      lambda.destroy();
    },
  };
}
