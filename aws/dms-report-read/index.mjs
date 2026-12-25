import { isUuid, routes } from "../task2-shared/assertions.mjs";
import {
  createEndpoint,
  onlyFields,
  reply,
} from "../task2-shared/endpoint.mjs";
import { headObject } from "../task2-shared/object-existence.mjs";

const table = "dms-report-requests";
const bucket = "dms-app-storage";
const key = (owner, reportId) => ({
  patientId: { S: owner },
  reportId: { S: reportId },
});
const objectKey = (owner, id) => `task2/reports/${owner}/${id}.csv`;
const isLive = (row) => row.demo === undefined || row.demo.BOOL === false;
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
  if (
    row.patientId?.S !== owner ||
    !isUuid(id) ||
    !isLive(row) ||
    !["Processing", "Ready", "Failed"].includes(status) ||
    ![rangeStart, rangeEnd, createdAt].every(
      (value) =>
        typeof value === "string" &&
        value.endsWith("Z") &&
        Number.isFinite(Date.parse(value)),
    ) ||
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
    ...(count !== undefined && { rowCount: Number(count) }),
    canDownload: ready(row, owner, id),
  };
}

export function createReportReadHandler(storage, settings) {
  return createEndpoint(
    "report-read",
    {
      [`POST ${routes.reportList}`]: async (owner, { after, ...extra }) => {
        if (
          Object.keys(extra).length ||
          (after !== undefined && !isUuid(after))
        )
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
      [`POST ${routes.reportDownload}`]: async (owner, input) => {
        if (!onlyFields(input, ["reportId"]) || !isUuid(input.reportId))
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
    },
    settings,
  );
}

let runtime;
export async function handler(event) {
  if (!runtime) {
    const [ddb, s3, signer] = await Promise.all([
      import("@aws-sdk/client-dynamodb"),
      import("@aws-sdk/client-s3"),
      import("@aws-sdk/s3-request-presigner"),
    ]);
    const db = new ddb.DynamoDBClient({});
    const store = new s3.S3Client({});
    runtime = createReportReadHandler({
      query: (input) => db.send(new ddb.QueryCommand(input)),
      get: (input) => db.send(new ddb.GetItemCommand(input)),
      head: (input) => store.send(new s3.HeadObjectCommand(input)),
      list: (input) => store.send(new s3.ListObjectsV2Command(input)),
      async sign(input) {
        const expiresAt = new Date(Date.now() + 60_000).toISOString();
        const url = await signer.getSignedUrl(
          store,
          new s3.GetObjectCommand({
            ...input,
            ResponseCacheControl: "private, no-store",
            ResponseContentDisposition:
              "attachment; filename=glucose-report.csv",
            ResponseContentType: "text/csv; charset=utf-8",
          }),
          { expiresIn: 60 },
        );
        return { url, expiresAt };
      },
    });
  }
  return runtime(event);
}
