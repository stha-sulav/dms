import { verifyAssertion } from "../task2-shared/assertions.mjs";
import {
  notificationAudience,
  notificationPath,
  notificationTopicName,
  parseNotificationEnvelope,
} from "../task2-shared/notification-events.mjs";

const operation = `POST ${notificationPath}`;
const reply = (statusCode, status) => ({
  statusCode,
  headers: { "content-type": "application/json", "cache-control": "no-store" },
  body: JSON.stringify({ status }),
});

export function createPublisher(env, publish) {
  return async (request) => {
    if (env.DMS_NOTIFICATION_PUBLISHER_ENABLED !== "true")
      return reply(503, "disabled");
    const account = env.DMS_NOTIFICATION_ACCOUNT_ID;
    const context = request?.requestContext;
    const topic = `arn:aws:sns:us-east-1:${account}:${notificationTopicName}`;
    if (
      !/^\d{12}$/.test(account ?? "") ||
      !env.DMS_NOTIFICATION_API_ID ||
      env.DMS_NOTIFICATION_TOPIC_ARN !== topic
    )
      return reply(503, "unavailable");
    if (
      request?.version !== "2.0" ||
      request.routeKey !== operation ||
      request.rawPath !== notificationPath ||
      request.rawQueryString !== "" ||
      request.isBase64Encoded !== false ||
      context?.apiId !== env.DMS_NOTIFICATION_API_ID ||
      context.accountId !== account ||
      context.stage !== "$default" ||
      context.http?.method !== "POST"
    )
      return reply(404, "unknown-operation");
    const caller = context.authorizer?.iam?.userArn;
    const callerPrefix = `arn:aws:sts::${account}:assumed-role/LabRole/`;
    if (
      typeof caller !== "string" ||
      !caller.startsWith(callerPrefix) ||
      !/^[\w+=,.@-]{2,64}$/.test(caller.slice(callerPrefix.length))
    )
      return reply(403, "denied");
    const event = parseNotificationEnvelope(request.body);
    if (!event) return reply(400, "invalid-event");
    let publicKeys;
    try {
      publicKeys = JSON.parse(env.TASK2_ASSERTION_PUBLIC_KEYS);
    } catch {
      return reply(503, "unavailable");
    }
    const verifiedEvent = verifyAssertion({
      token: request.headers?.["x-dms-assertion"],
      operation,
      audience: notificationAudience,
      body: request.body,
      publicKeys,
    });
    if (verifiedEvent !== event.eventId) return reply(403, "denied");
    try {
      await publish({
        TopicArn: topic,
        Message: JSON.stringify(event),
        MessageAttributes: {
          version: { DataType: "Number", StringValue: "1" },
          type: { DataType: "String", StringValue: event.type },
        },
      });
      return reply(202, "accepted");
    } catch {
      console.warn("Application notification publication unconfirmed");
      return reply(503, "unavailable");
    }
  };
}

export const handler = createPublisher(process.env, async (input) => {
  const { SNSClient, PublishCommand } = await import("@aws-sdk/client-sns");
  const client = new SNSClient({ region: "us-east-1", maxAttempts: 1 });
  try {
    const result = await client.send(new PublishCommand(input), {
      abortSignal: AbortSignal.timeout(5_000),
    });
    if (!result.MessageId) throw new Error("Missing SNS receipt");
  } finally {
    client.destroy();
  }
});
