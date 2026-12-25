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
