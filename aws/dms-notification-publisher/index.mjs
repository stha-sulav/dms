import { randomUUID } from "node:crypto";
import {
  parseReportCompletionEvent,
  reportEventAccount,
  reportEventRegion,
} from "../report-completion-event.mjs";
import { handleEmailPreferences } from "./email-enrollment.mjs";
import {
  createEmailServices,
  emailIdentityBudgetMs,
  emailRequestTimeoutMs,
} from "./email-services.mjs";

const table = "dms-report-requests";
const email = {
  Subject: "DMS report notification (demo)",
  Message: "Demo only: a report is ready. Open My Reports to view it.",
};
const uuid =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
function plan(r, mode) {
  const d = r.dynamodb;
  if (
    r.eventName !== "MODIFY" ||
    d?.OldImage?.status?.S !== "Processing" ||
    d?.NewImage?.status?.S !== "Ready"
  )
    return [];
  const patientId = d.Keys?.patientId?.S,
    reportId = d.Keys?.reportId?.S;
  if (typeof patientId !== "string" || typeof reportId !== "string")
    throw Error("Missing keys");
  const syntheticIds =
    /^demo-patient-[0-9]{2,8}$/.test(patientId) &&
    /^demo-report-[0-9]{2,8}$/.test(reportId);
  if (mode === "demo") {
    if (!syntheticIds) return [];
    return [
      ["demoInbox", "dms-report-inbox", { Message: "INBOX_TEST" }],
      ["demoEmail", "dms-report-ready", email],
    ];
  }
  if (syntheticIds || d.NewImage.demo?.BOOL === true) return [];
  if (
    mode !== "live" ||
    !uuid.test(patientId) ||
    !uuid.test(reportId) ||
    (d.NewImage.demo !== undefined && d.NewImage.demo.BOOL !== false)
  )
    throw Error("Check mode or keys");
  return [
    [
      "liveInbox",
      "dms-report-inbox",
      {
        Message: JSON.stringify({ type: "REPORT_READY", patientId, reportId }),
      },
    ],
  ];
}
function sample(status) {
  return {
    eventName: "MODIFY",
    dynamodb: {
      Keys: {
        patientId: { S: "demo-patient-01" },
        reportId: { S: "demo-report-01" },
      },
      OldImage: { status: { S: status } },
      NewImage: { status: { S: "Ready" } },
    },
  };
}
export async function handler(event, context) {
  if (event?.source === "aws.s3")
    return publishFromCompletion(event, process.env);
  if (event?.requestContext || event?.routeKey) {
    return handleEmailPreferences(event, process.env, () => {
      const match = /^arn:aws:lambda:([a-z0-9-]+):(\d{12}):function:/.exec(
        context?.invokedFunctionArn ?? "",
      );
      if (!match) throw new Error("Invalid publisher context");
      return createEmailServices(match[1], match[2], process.env);
    });
  }
  if (
    event?.source !== undefined ||
    event?.["detail-type"] !== undefined ||
    event?.resources !== undefined
  )
    return reconcileEmail(event, context, process.env);
  if (event?.dryRun === true && !event.Records)
    return {
      mode: "DRY_RUN",
      planned: plan(sample("Processing"), "demo").length,
      unrelated: plan(sample("Ready"), "demo").length,
      published: 0,
    };
  if (!event?.Records?.length) throw Error("Expected stream records");
  const [, partition, , region, account] =
    context.invokedFunctionArn.split(":");
  const arn = "arn:" + partition + ":";
  const mode = process.env.PUBLISH_MODE;
  if (!["demo", "live"].includes(mode))
    throw Error("Set PUBLISH_MODE before enabling stream");
  const { DynamoDBClient, UpdateItemCommand, GetItemCommand } = await import(
    "@aws-sdk/client-dynamodb"
  );
  const { SNSClient, PublishCommand } = await import("@aws-sdk/client-sns");
  const db = new DynamoDBClient({ region }),
    sns = new SNSClient({ region });
  let published = 0;
  for (const r of event.Records) {
    if (
      r.eventSource !== "aws:dynamodb" ||
      !r.eventSourceARN?.startsWith(
        arn +
          "dynamodb:" +
          region +
          ":" +
          account +
          ":table/" +
          table +
          "/stream/",
      )
    )
      throw Error("Unexpected stream");
    for (const [channel, topic, body] of plan(r, mode)) {
      const key = { TableName: table, Key: r.dynamodb.Keys };
      const names = {
        "#s": "status",
        "#m": "sns_" + channel + "Id",
        "#l": "sns_" + channel + "Lease",
        "#o": "sns_" + channel + "Owner",
      };
      const values = {
        ":ready": { S: "Ready" },
        ":owner": { S: context.awsRequestId },
      };
      const now = Date.now();
      try {
        await db.send(
          new UpdateItemCommand({
            ...key,
            ExpressionAttributeNames: names,
            ExpressionAttributeValues: {
              ...values,
              ":now": { N: String(now) },
              ":expiry": { N: String(now + 60000) },
            },
            ConditionExpression:
              "#s = :ready AND attribute_not_exists(#m) AND (attribute_not_exists(#l) OR #l < :now)",
            UpdateExpression: "SET #l = :expiry, #o = :owner",
          }),
        );
      } catch (err) {
        if (err.name !== "ConditionalCheckFailedException") throw err;
        const { Item } = await db.send(
          new GetItemCommand({ ...key, ConsistentRead: true }),
        );
        if (Item?.status?.S !== "Ready" || Item[names["#m"]]) continue;
        throw Error("Channel busy; retry later");
      }
      try {
        const d = r.dynamodb;
        if (
          channel === "demoEmail" &&
          d.Keys.patientId.S === "demo-patient-04" &&
          d.Keys.reportId.S === "demo-report-07" &&
          d.NewImage.demo?.BOOL === true &&
          d.NewImage.simulateEmailFailureOnce?.BOOL === true
        ) {
          const { Item } = await db.send(
            new GetItemCommand({ ...key, ConsistentRead: true }),
          );
          if (
            Item?.simulateEmailFailureOnce?.BOOL === true &&
            !Item.demoEmailFailureAt
          ) {
            await db.send(
              new UpdateItemCommand({
                ...key,
                ConditionExpression:
                  "#o = :owner AND #s = :ready AND #d = :yes AND simulateEmailFailureOnce = :yes AND attribute_not_exists(demoEmailFailureAt)",
                ExpressionAttributeNames: {
                  "#o": names["#o"],
                  "#s": "status",
                  "#d": "demo",
                },
                ExpressionAttributeValues: {
                  ...values,
                  ":yes": { BOOL: true },
                  ":no": { BOOL: false },
                  ":at": { S: new Date().toISOString() },
                },
                UpdateExpression:
                  "SET demoEmailFailureAt = :at, simulateEmailFailureOnce = :no",
              }),
            );
            throw Error("SIMULATED_DEMO_EMAIL_FAILURE_BEFORE_SNS");
          }
        }
        const { MessageId } = await sns.send(
          new PublishCommand({
            TopicArn: arn + "sns:" + region + ":" + account + ":" + topic,
            ...body,
          }),
        );
        console.info({ channel, MessageId });
        await db.send(
          new UpdateItemCommand({
            ...key,
            ExpressionAttributeNames: names,
            ExpressionAttributeValues: { ...values, ":id": { S: MessageId } },
            ConditionExpression: "#s = :ready AND #o = :owner",
            UpdateExpression: "SET #m = :id REMOVE #l, #o",
          }),
        );
        published++;
      } catch (err) {
        await db
          .send(
            new UpdateItemCommand({
              ...key,
              ExpressionAttributeNames: {
                "#o": names["#o"],
                "#l": names["#l"],
              },
              ExpressionAttributeValues: { ":owner": values[":owner"] },
              ConditionExpression: "#o = :owner",
              UpdateExpression: "REMOVE #l, #o",
            }),
          )
          .catch(() => {});
        throw err;
      }
    }
  }
  return { published };
}

const reportEmail = {
  Subject: "Your DMS report is ready",
  Message:
    "Sign in to the Diabetes Management System and open My Reports to view your report.",
};
const emailCheckpoint = {
  patientId: { S: "notification-email-reconciliation" },
  reportId: { S: "report-ready" },
};
const requestTimeoutMs = emailRequestTimeoutMs;
const emailLeaseMs = 60000;
const maxScanPages = 10;
const maxScanPageSize = 10;
function validateEmailSchedule(event, context, ruleArn) {
  const rule = /^arn:aws:events:([a-z0-9-]+):(\d{12}):rule\/[\w.-]+$/.exec(
    ruleArn ?? "",
  );
  if (
    !rule ||
    !context?.invokedFunctionArn?.startsWith(
      `arn:aws:lambda:${rule[1]}:${rule[2]}:function:`,
    ) ||
    event.version !== "0" ||
    event.source !== "aws.events" ||
    event["detail-type"] !== "Scheduled Event" ||
    event.region !== rule[1] ||
    event.account !== rule[2] ||
    !Array.isArray(event.resources) ||
    event.resources.length !== 1 ||
    event.resources[0] !== ruleArn ||
    !event.detail ||
    typeof event.detail !== "object" ||
    Array.isArray(event.detail) ||
    Object.keys(event.detail).length !== 0 ||
    Object.hasOwn(event, "Records")
  )
    throw new Error("Invalid report email schedule event");
  return { region: rule[1], account: rule[2] };
}

function emailReady(item, patientId, reportId, cutoff) {
  return (
    typeof patientId === "string" &&
    uuid.test(patientId) &&
    typeof reportId === "string" &&
    uuid.test(reportId) &&
    item?.patientId?.S === patientId &&
    item.reportId?.S === reportId &&
    item.status?.S === "Ready" &&
    (item.demo === undefined || item.demo?.BOOL === false) &&
    item.sns_scheduledEmailId === undefined &&
    item.fileKey?.S === `task2/reports/${patientId}/${reportId}.csv` &&
    canonicalTime(item.updatedAt?.S) &&
    item.updatedAt.S > cutoff
  );
}

function canonicalTime(value) {
  return (
    typeof value === "string" &&
    Number.isFinite(Date.parse(value)) &&
    new Date(value).toISOString() === value
  );
}

async function publishEnrolledEmail(store, sns, registry, key, row, recipient) {
  const now = Date.now();
  const expiry = now + emailLeaseMs;
  const owner = { S: randomUUID() };
  try {
    await store.update(key, {
      ConditionExpression:
        "#status = :ready AND #file = :file AND updatedAt = :at AND (attribute_not_exists(demo) OR demo = :no) AND attribute_not_exists(sns_scheduledEmailId) AND (attribute_not_exists(sns_scheduledEmailLease) OR sns_scheduledEmailLease < :now)",
      UpdateExpression:
        "SET sns_scheduledEmailLease = :expiry, sns_scheduledEmailOwner = :owner",
      ExpressionAttributeNames: { "#status": "status", "#file": "fileKey" },
      ExpressionAttributeValues: {
        ":ready": { S: "Ready" },
        ":file": row.fileKey,
        ":at": row.updatedAt,
        ":no": { BOOL: false },
        ":now": { N: String(now) },
        ":expiry": { N: String(expiry) },
        ":owner": owner,
      },
    });
  } catch (error) {
    if (error.name === "ConditionalCheckFailedException") return false;
    throw error;
  }

  if (!(await registry.current(key.patientId.S, recipient))) return false;
  if (Date.now() + 2 * requestTimeoutMs >= expiry)
    throw new Error("Email lease expired");
  // Let the bounded lease expire on errors, including ambiguous SNS acceptance.
  const { MessageId } = await sns.publish({
    TopicArn: recipient.topicArn,
    ...reportEmail,
  });
  if (typeof MessageId !== "string" || !MessageId)
    throw new Error("SNS returned no message ID");
  await store.update(key, {
    ConditionExpression:
      "sns_scheduledEmailOwner = :owner AND attribute_not_exists(sns_scheduledEmailId)",
    UpdateExpression:
      "SET sns_scheduledEmailId = :id REMOVE sns_scheduledEmailLease, sns_scheduledEmailOwner",
    ExpressionAttributeValues: { ":owner": owner, ":id": { S: MessageId } },
  });
  return true;
}

async function deliverReportEmail({ store, sns, enrollment }, key, cutoff) {
  const patientId = key.patientId.S;
  const row = await store.get(key);
  if (!emailReady(row, patientId, key.reportId.S, cutoff)) return false;
  const recipient = await enrollment.recipient(patientId, row.updatedAt.S);
  return Boolean(
    recipient &&
      (await publishEnrolledEmail(store, sns, enrollment, key, row, recipient)),
  );
}

async function publishFromCompletion(event, env) {
  const { patientId, reportId } = parseReportCompletionEvent(event);
  if (
    env.ENABLE_EVENT_EMAIL_WRITES !== "true" ||
    env.ENABLE_REPORT_EMAIL_ENROLLMENT !== "true"
  )
    return { mode: "EMAIL_DISABLED" };
  const cutoff = env.REPORT_EMAIL_CUTOFF;
  if (!canonicalTime(cutoff)) throw new Error("Invalid report email cutoff");
  const services = await createEmailServices(
    reportEventRegion,
    reportEventAccount,
    env,
  );
  try {
    const published = await deliverReportEmail(
      services,
      { patientId: { S: patientId }, reportId: { S: reportId } },
      cutoff,
    );
    return { mode: "EVENT_EMAIL", published: Number(published) };
  } catch {
    throw new Error("Event report email delivery failed");
  } finally {
    services.close();
  }
}

async function reconcileEmail(event, context, env) {
  const { region, account } = validateEmailSchedule(
    event,
    context,
    env.REPORT_EMAIL_RULE_ARN,
  );
  if (
    env.ENABLE_SCHEDULED_EMAIL_WRITES !== "true" ||
    env.ENABLE_REPORT_EMAIL_ENROLLMENT !== "true"
  )
    return { mode: "EMAIL_DISABLED" };
  const cutoff = env.REPORT_EMAIL_CUTOFF;
  if (
    !canonicalTime(cutoff) ||
    typeof context.getRemainingTimeInMillis !== "function"
  )
    throw new Error("Invalid report email schedule configuration");
  const services = await createEmailServices(region, account, env);
  const { store, close } = services;

  let stage = "checkpoint";
  try {
    const checkpoint = await store.get(emailCheckpoint);
    let revision = checkpoint?.revision?.S;
    let cursor =
      checkpoint?.cutoff?.S === cutoff ? checkpoint.cursor?.M : undefined;
    const totals = { pages: 0, published: 0, failed: 0 };
    let state = "continued";
    while (totals.pages < maxScanPages) {
      // Reserve time for scanning and checkpointing, plus identity and delivery calls.
      const limit = Math.min(
        maxScanPageSize,
        Math.floor(
          (context.getRemainingTimeInMillis() - 2 * requestTimeoutMs - 2000) /
            (8 * requestTimeoutMs + emailIdentityBudgetMs),
        ),
      );
      if (limit < 1) {
        if (totals.pages === 0) {
          stage = "time budget";
          throw new Error();
        }
        break;
      }
      stage = "scan";
      const page = await store.scan({
        ExclusiveStartKey: cursor,
        Limit: limit,
        ProjectionExpression:
          "patientId, reportId, #status, demo, #file, updatedAt, sns_scheduledEmailId",
        FilterExpression:
          "#status = :ready AND updatedAt > :cutoff AND (attribute_not_exists(demo) OR demo = :no) AND attribute_not_exists(sns_scheduledEmailId)",
        ExpressionAttributeNames: { "#status": "status", "#file": "fileKey" },
        ExpressionAttributeValues: {
          ":ready": { S: "Ready" },
          ":cutoff": { S: cutoff },
          ":no": { BOOL: false },
        },
      });
      for (const item of page.Items ?? []) {
        const patientId = item.patientId?.S;
        const reportId = item.reportId?.S;
        if (!emailReady(item, patientId, reportId, cutoff)) continue;
        const key = { patientId: item.patientId, reportId: item.reportId };
        try {
          if (await deliverReportEmail(services, key, cutoff))
            totals.published++;
        } catch {
          totals.failed++;
        }
      }

      stage = "checkpoint";
      cursor = Object.keys(page.LastEvaluatedKey ?? {}).length
        ? page.LastEvaluatedKey
        : undefined;
      const next = randomUUID();
      try {
        await store.update(emailCheckpoint, {
          ConditionExpression: revision
            ? "#revision = :previous"
            : "attribute_not_exists(#revision)",
          UpdateExpression: cursor
            ? "SET #revision = :next, #cutoff = :cutoff, #cursor = :cursor"
            : "SET #revision = :next, #cutoff = :cutoff REMOVE #cursor",
          ExpressionAttributeNames: {
            "#revision": "revision",
            "#cutoff": "cutoff",
            "#cursor": "cursor",
          },
          ExpressionAttributeValues: {
            ":next": { S: next },
            ":cutoff": { S: cutoff },
            ...(revision && { ":previous": { S: revision } }),
            ...(cursor && { ":cursor": { M: cursor } }),
          },
        });
      } catch (error) {
        if (error.name !== "ConditionalCheckFailedException") throw error;
        state = "overlap";
        break;
      }
      totals.pages++;
      revision = next;
      if (!cursor) {
        state = "complete";
        break;
      }
    }
    const result = { mode: "SCHEDULED_EMAIL", state, ...totals };
    console.info(result);
    if (totals.failed) {
      stage = "delivery";
      throw new Error();
    }
    return result;
  } catch {
    throw new Error(`Scheduled report email failed at ${stage}`);
  } finally {
    close();
  }
}
