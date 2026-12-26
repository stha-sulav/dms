import { createHash, randomBytes, timingSafeEqual } from "node:crypto";

export const isUuid = (value) =>
  typeof value === "string" &&
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(
    value,
  );

export const str = (S) => ({ S });
export const newJobAuthorization = () => randomBytes(32).toString("base64url");
export const authorizationDigest = (value) =>
  createHash("sha256").update(value).digest("hex");

export function parseReportJob(body) {
  try {
    const job = JSON.parse(body);
    if (
      Object.keys(job).length === 3 &&
      typeof job.patientId === "string" &&
      typeof job.reportId === "string" &&
      typeof job.authorization === "string" &&
      /^[A-Za-z0-9_-]{43}$/.test(job.authorization)
    )
      return job;
  } catch {}
  return null;
}

export function verifiedJobDigest(job, item) {
  const expected = item?.authorizationDigest?.S;
  if (typeof expected !== "string" || !/^[0-9a-f]{64}$/.test(expected))
    return null;
  const actual = authorizationDigest(job.authorization);
  return timingSafeEqual(
    Buffer.from(actual, "hex"),
    Buffer.from(expected, "hex"),
  )
    ? actual
    : null;
}
