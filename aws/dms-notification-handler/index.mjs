const sql = `
WITH owner_row AS (
 SELECT user_id FROM public.patient_profiles WHERE id = $1::uuid
), added AS (
 INSERT INTO public.notifications
 (user_id,type,title,message,status,deduplication_key,sent_at)
 SELECT user_id,'SYSTEM','Your report is ready',
 'Open My Reports to download your seven-day report.','SENT',$2,now()
 FROM owner_row ON CONFLICT (deduplication_key) DO NOTHING RETURNING 1
)
SELECT EXISTS(SELECT FROM owner_row) AS found, EXISTS(SELECT FROM added) AS inserted`;

export async function insert(db, patientId, reportId) {
  const {
    rows: [result],
  } = await db.query(sql, [
    patientId,
    "report-ready:" + patientId + ":" + reportId,
  ]);
  if (!result.found) throw new Error("Missing profile");
  return result.inserted ? "INSERTED" : "DUPLICATE";
}

const uuid =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
function parse(record, topic) {
  if (
    !topic ||
    record?.EventSource !== "aws:sns" ||
    record.Sns?.TopicArn !== topic
  )
    throw new Error("Unexpected source");
  const { type, patientId, reportId } = JSON.parse(record.Sns.Message) ?? {};
  if (
    type !== "REPORT_READY" ||
    typeof patientId !== "string" ||
    !uuid.test(patientId) ||
    typeof reportId !== "string" ||
    !uuid.test(reportId)
  )
    throw new Error("Invalid request");
  return { patientId, reportId };
}

export async function handler(event) {
  const e = process.env;
  if (event?.dryRun === true && !event.Records) {
    const sample = {
      type: "REPORT_READY",
      patientId: "11111111-1111-4111-8111-111111111111",
      reportId: "22222222-2222-8222-8222-222222222222",
    };
    parse(
      {
        EventSource: "aws:sns",
        Sns: { TopicArn: "mock", Message: JSON.stringify(sample) },
      },
      "mock",
    );
    return { mode: "DRY_RUN", sampleParsed: true, databaseWrites: 0 };
  }
  let stage = "validate";
  try {
    if (
      event?.Records?.length !== 1 ||
      !e.INBOX_TOPIC_ARN?.endsWith(":dms-report-inbox")
    )
      throw Error();
    const record = event.Records[0];
    if (
      record?.EventSource === "aws:sns" &&
      record.Sns?.TopicArn === e.INBOX_TOPIC_ARN &&
      record.Sns.Message === "INBOX_TEST" &&
      e.ENABLE_WRITES === "false"
    ) {
      const result = { mode: "SNS_TEST", databaseWrites: 0 };
      console.info(JSON.stringify(result));
      return result;
    }
    const { patientId, reportId } = parse(event.Records[0], e.INBOX_TOPIC_ARN);
    if (
      e.ENABLE_WRITES !== "true" ||
      !["DB_HOST", "DB_NAME", "DB_USER", "DB_PASSWORD"].every((k) => e[k])
    )
      throw Error();
    stage = "verify report";
    const { DynamoDBClient, GetItemCommand } = await import(
      "@aws-sdk/client-dynamodb"
    );
    const { Item } = await new DynamoDBClient({}).send(
      new GetItemCommand({
        TableName: "dms-report-requests",
        ConsistentRead: true,
        Key: { patientId: { S: patientId }, reportId: { S: reportId } },
      }),
    );
    if (
      Item?.status?.S !== "Ready" ||
      Item.patientId?.S !== patientId ||
      Item.reportId?.S !== reportId ||
      (Item.demo !== undefined && Item.demo.BOOL !== false)
    )
      throw Error();
    stage = "database";
    const { default: pg } = await import("pg");
    const db = new pg.Client({
      host: e.DB_HOST,
      port: Number(e.DB_PORT || 5432),
      database: e.DB_NAME,
      user: e.DB_USER,
      password: e.DB_PASSWORD,
      ssl: { rejectUnauthorized: true },
      connectionTimeoutMillis: 6000,
      statement_timeout: 5000,
    });
    try {
      await db.connect();
      const status = await insert(db, patientId, reportId);
      console.info({ status });
      return { status };
    } finally {
      await db.end().catch(() => {});
    }
  } catch {
    throw new Error("Inbox notification failed at " + stage);
  }
}
