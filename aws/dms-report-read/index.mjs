import { verifyPatientSubject } from "../dms-report-request/patient-authorization.mjs";
import { isUuid } from "../report-job.mjs";
import { VERIFY_REPORT_OWNERSHIP } from "../report-ownership.mjs";
import { headObject } from "../task2-shared/object-existence.mjs";

const table = "dms-report-requests";
const bucket = "dms-app-storage";
const listRoute = "POST /report-reads/list";
const downloadRoute = "POST /report-reads/download";
const downloadExpirySeconds = 60;
const reply = (statusCode, body) => ({
  statusCode,
  headers: {
    "content-type": "application/json",
    "cache-control": "private, no-store",
  },
  body: JSON.stringify(body),
});
const unavailable = () => reply(503, { error: "Operation unavailable" });
const forbidden = () => reply(403, { error: "Access denied" });
const key = (owner, reportId) => ({
  patientId: { S: owner },
  reportId: { S: reportId },
});
const objectKey = (owner, id) => `task2/reports/${owner}/${id}.csv`;
const isLive = (row) => row.demo === undefined || row.demo.BOOL === false;
const isUtcTime = (value) =>
  typeof value === "string" &&
  value.endsWith("Z") &&
  Number.isFinite(Date.parse(value));
const ready = (row, owner, id) =>
  row?.patientId?.S === owner &&
  row.reportId?.S === id &&
  isLive(row) &&
  row.status?.S === "Ready" &&
  row.fileKey?.S === objectKey(owner, id);

function project(row, owner) {
  const id = row.reportId?.S;
  const status = row.status?.S;
  const rangeStart = row.rangeStart?.S;
  const rangeEnd = row.rangeEnd?.S;
  const createdAt = row.createdAt?.S;
  const generatedAt = status === "Ready" ? row.updatedAt?.S : undefined;
  if (
    row.patientId?.S !== owner ||
    !isUuid(id) ||
    !isLive(row) ||
    !["Processing", "Ready", "Failed"].includes(status) ||
    ![rangeStart, rangeEnd, createdAt].every(isUtcTime) ||
    Date.parse(rangeStart) >= Date.parse(rangeEnd)
  )
    throw new Error("Invalid report record");
  const count = row.rowCount?.N;
  if (
    count !== undefined &&
    (!/^\d+$/.test(count) || !Number.isSafeInteger(Number(count)))
  )
    throw new Error("Invalid row count");
  return {
    id,
    status,
    rangeStart,
    rangeEnd,
    createdAt,
    ...(isUtcTime(generatedAt) && { generatedAt }),
    ...(count !== undefined && { rowCount: Number(count) }),
    canDownload: ready(row, owner, id),
  };
}

/** @param {Record<string, string | undefined>} settings */
export function createReportReadHandler(storage, settings = process.env) {
  const operations = {
    [listRoute]: async (owner, { after, ...extra }) => {
      if (Object.keys(extra).length || (after !== undefined && !isUuid(after)))
        return reply(400, { error: "Invalid cursor" });
      const { Items = [], LastEvaluatedKey: next } = await storage.query({
        TableName: table,
        ConsistentRead: true,
        Limit: 20,
        KeyConditionExpression: "patientId = :owner",
        ExpressionAttributeValues: { ":owner": { S: owner } },
        ...(after && { ExclusiveStartKey: key(owner, after) }),
      });
      const reports = Items.map((row) => project(row, owner));
      if (
        next &&
        Object.keys(next).length &&
        (next.patientId?.S !== owner || !isUuid(next.reportId?.S))
      )
        throw new Error("Invalid cursor partition");
      reports.sort(
        (a, b) =>
          Date.parse(b.createdAt) - Date.parse(a.createdAt) ||
          a.id.localeCompare(b.id),
      );
      return reply(200, { reports, next: next?.reportId?.S });
    },
    [downloadRoute]: async (owner, input) => {
      if (Object.keys(input).length !== 1 || !isUuid(input.reportId))
        return reply(400, { error: "Invalid report ID" });
      const { reportId } = input;
      const { Item } = await storage.get({
        TableName: table,
        Key: key(owner, reportId),
        ConsistentRead: true,
      });
      if (!ready(Item, owner, reportId))
        return reply(404, { error: "Report unavailable" });
      const object = { Bucket: bucket, Key: objectKey(owner, reportId) };
      if (!(await headObject(storage, object)))
        return reply(404, { error: "Report unavailable" });
      return reply(200, await storage.sign(object));
    },
  };
  return async (event) => {
    const route = event?.routeKey;
    if (
      !Object.hasOwn(operations, route) ||
      event.requestContext?.http?.method !== "POST" ||
      event.rawPath !== route.slice(5) ||
      event.rawQueryString ||
      event.isBase64Encoded
    )
      return reply(404, { error: "Unknown operation" });
    if (settings.TASK2_API_ENABLED !== "true") return unavailable();

    const role = settings.APP_ROLE_ARN?.match(
      /^arn:aws:iam::([0-9]{12}):role\/(?:[^/]+\/)*([^/]+)$/,
    );
    const caller = event.requestContext?.authorizer?.iam?.userArn;
    if (
      !role ||
      typeof caller !== "string" ||
      !caller.startsWith(`arn:aws:sts::${role[1]}:assumed-role/${role[2]}/`)
    )
      return forbidden();
    const functionArn = settings.REPORT_OWNERSHIP_FUNCTION_ARN;
    if (
      functionArn !==
      `arn:aws:lambda:us-east-1:${role[1]}:function:dms-report-export`
    )
      return unavailable();

    if (typeof event.body !== "string")
      return reply(400, { error: "Invalid body" });
    if (Buffer.byteLength(event.body) > 1024)
      return reply(413, { error: "Body too large" });
    let input;
    try {
      input = JSON.parse(event.body);
    } catch {
      return reply(400, { error: "Invalid body" });
    }
    if (!input || typeof input !== "object" || Array.isArray(input))
      return reply(400, { error: "Invalid body" });
    const { patientId, ...operationInput } = input;
    if (!isUuid(patientId)) return reply(400, { error: "Invalid patient ID" });
    try {
      const verification = await verifyPatientSubject(
        event.headers?.["x-dms-cognito-access-token"],
        settings,
      );
      if (!verification.subject)
        return verification.unavailable ? unavailable() : forbidden();
      const { StatusCode, FunctionError, Payload } = await storage.invoke(
        {
          FunctionName: functionArn,
          InvocationType: "RequestResponse",
          Payload: Buffer.from(
            JSON.stringify({
              operation: VERIFY_REPORT_OWNERSHIP,
              subject: verification.subject,
              patientId,
            }),
          ),
        },
        { abortSignal: AbortSignal.timeout(12_000) },
      );
      if (
        StatusCode !== 200 ||
        FunctionError !== undefined ||
        !(Payload instanceof Uint8Array)
      )
        return unavailable();
      const result = Buffer.from(Payload).toString("utf8");
      if (result === "false") return forbidden();
      if (result !== "true") return unavailable();
      return await operations[route](patientId, operationInput);
    } catch {
      return unavailable();
    }
  };
}

export async function signReportObject(
  store,
  GetObjectCommand,
  getSignedUrl,
  input,
) {
  const signingDate = new Date();
  const url = await getSignedUrl(
    store,
    new GetObjectCommand({
      ...input,
      ResponseCacheControl: "private, no-store",
      ResponseContentDisposition: "attachment; filename=glucose-report.csv",
      ResponseContentType: "text/csv; charset=utf-8",
    }),
    { signingDate, expiresIn: downloadExpirySeconds },
  );
  return {
    url,
    expiresAt: new Date(
      Math.floor(signingDate.getTime() / 1000) * 1000 +
        downloadExpirySeconds * 1000,
    ).toISOString(),
  };
}

let runtime;
export async function handler(event) {
  if (!runtime) {
    const [ddb, s3, signer, lambda] = await Promise.all([
      import("@aws-sdk/client-dynamodb"),
      import("@aws-sdk/client-s3"),
      import("@aws-sdk/s3-request-presigner"),
      import("@aws-sdk/client-lambda"),
    ]);
    const db = new ddb.DynamoDBClient({});
    const store = new s3.S3Client({});
    const functions = new lambda.LambdaClient({ maxAttempts: 1 });
    runtime = createReportReadHandler({
      invoke: (input, options) =>
        functions.send(new lambda.InvokeCommand(input), options),
      query: (input) => db.send(new ddb.QueryCommand(input)),
      get: (input) => db.send(new ddb.GetItemCommand(input)),
      head: (input) => store.send(new s3.HeadObjectCommand(input)),
      list: (input) => store.send(new s3.ListObjectsV2Command(input)),
      sign: (input) =>
        signReportObject(
          store,
          s3.GetObjectCommand,
          signer.getSignedUrl,
          input,
        ),
    });
  }
  return runtime(event);
}
