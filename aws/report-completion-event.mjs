export const reportEventAccount = "018872551527";
export const reportEventRegion = "us-east-1";
export const reportEventBucket = "dms-app-storage";

const uuid =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const eventId = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;

export function reportCompletionKey(patientId, reportId) {
  return `task2/report-events/${patientId}/${reportId}.json`;
}

export function parseReportCompletionEvent(event) {
  if (
    event?.version !== "0" ||
    event.source !== "aws.s3" ||
    event["detail-type"] !== "Object Created" ||
    event.account !== reportEventAccount ||
    event.region !== reportEventRegion ||
    typeof event.id !== "string" ||
    event.id.length !== 36 ||
    !eventId.test(event.id) ||
    typeof event.time !== "string" ||
    !event.time.endsWith("Z") ||
    !Number.isFinite(Date.parse(event.time)) ||
    !Array.isArray(event.resources) ||
    event.resources.length !== 1 ||
    event.resources[0] !== `arn:aws:s3:::${reportEventBucket}` ||
    event.detail?.version !== "0" ||
    event.detail.bucket?.name !== reportEventBucket ||
    typeof event.detail.object?.key !== "string" ||
    Object.hasOwn(event, "Records") ||
    Object.hasOwn(event, "requestContext") ||
    Object.hasOwn(event, "routeKey")
  )
    throw new Error("Invalid report completion event");

  const key = event.detail.object.key;
  const [, , patientId, filename] = key.split("/");
  const reportId = filename?.slice(0, -5);
  if (
    patientId?.length !== 36 ||
    reportId?.length !== 36 ||
    !uuid.test(patientId) ||
    !uuid.test(reportId) ||
    key !== reportCompletionKey(patientId, reportId)
  )
    throw new Error("Invalid report completion key");
  return { patientId, reportId };
}
