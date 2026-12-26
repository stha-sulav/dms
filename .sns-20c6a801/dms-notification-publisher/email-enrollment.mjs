import { createHash, randomUUID } from "node:crypto";

export const emailPreferencesRoute = "/report-email/preferences";
const enrollmentKey = (patientId) => ({
  patientId: { S: "notification-email-registry-v1" },
  reportId: { S: patientId },
});
const fingerprint = (email) =>
  createHash("sha256").update(email, "utf8").digest("hex");
const uuid =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const pendingArn = "PendingConfirmation";
const snsConfirmationWindowMs = 48 * 60 * 60 * 1000;

export function createEmailEnrollment(store, sns, identity, topicPrefix) {
  const load = async (patientId) => {
    const item = await store.get(enrollmentKey(patientId));
    if (!item) return undefined;
    const entry = JSON.parse(item.enrollment.S);
    if (
      item.revision?.S !== entry.revision ||
      !entry.topicArn?.startsWith(topicPrefix) ||
      !uuid.test(entry.topicArn.slice(topicPrefix.length)) ||
      typeof entry.consent !== "boolean" ||
      !Number.isFinite(Date.parse(entry.consentAt)) ||
      !["reserved", "subscribing", "pending", "active"].includes(entry.state)
    )
      throw new Error("Invalid email registry entry");
    return entry;
  };

  async function save(patientId, previous, fields) {
    const entry = { ...fields, revision: randomUUID() };
    try {
      await store.update(enrollmentKey(patientId), {
        ConditionExpression: previous
          ? "#revision = :previous"
          : "attribute_not_exists(#revision)",
        UpdateExpression: "SET #revision = :revision, enrollment = :record",
        ExpressionAttributeNames: { "#revision": "revision" },
        ExpressionAttributeValues: {
          ":revision": { S: entry.revision },
          ":record": { S: JSON.stringify(entry) },
          ...(previous && { ":previous": { S: previous.revision } }),
        },
      });
      return entry;
    } catch (error) {
      if (error.name === "ConditionalCheckFailedException") return undefined;
      throw error;
    }
  }

  function matches(entry, patient) {
    return (
      entry?.subject === patient.subject &&
      entry?.username === patient.username &&
      typeof patient.email === "string" &&
      entry?.recipientSha256 === fingerprint(patient.email)
    );
  }

  async function inspect(entry, email) {
    const { Subscriptions, NextToken } = await sns.subscriptions(
      entry.topicArn,
    );
    if (NextToken || !Array.isArray(Subscriptions) || Subscriptions.length > 1)
      return { status: "blocked" };
    const sub = Subscriptions[0];
    if (!sub) return { status: "empty" };
    if (
      sub.TopicArn !== entry.topicArn ||
      sub.Protocol !== "email" ||
      sub.Endpoint !== email
    )
      return { status: "blocked" };
    if (sub.SubscriptionArn === pendingArn)
      return { status: entry.subscriptionArn ? "blocked" : "pending" };
    const arn = `${entry.topicArn}:`;
    return typeof sub.SubscriptionArn === "string" &&
      sub.SubscriptionArn.startsWith(arn) &&
      uuid.test(sub.SubscriptionArn.slice(arn.length)) &&
      (!entry.subscriptionArn || entry.subscriptionArn === sub.SubscriptionArn)
      ? { status: "active", subscriptionArn: sub.SubscriptionArn }
      : { status: "blocked" };
  }

  async function observe(patientId, entry, patient) {
    if (entry.state === "reserved") return { status: "pending" };
    const actual = await inspect(entry, patient.email);
    if (actual.status === "active") {
      if (entry.state === "active") return { status: "active", entry };
      const confirmed = await save(patientId, entry, {
        ...entry,
        state: "active",
        subscriptionArn: actual.subscriptionArn,
      });
      return confirmed
        ? { status: "active", entry: confirmed }
        : { status: "pending" };
    }
    return {
      status:
        actual.status === "blocked" || entry.state === "active"
          ? "blocked"
          : "pending",
    };
  }

  async function preferences(patientId, patient, action) {
    let entry = await load(patientId);
    if (entry && entry.subject !== patient.subject) return "blocked";
    if (action === "disable") {
      if (!entry?.consent) return "disabled";
      return (await save(patientId, entry, { ...entry, consent: false }))
        ? "disabled"
        : "retry";
    }
    if (action === "status") {
      if (!entry?.consent) return "disabled";
      if (!matches(entry, patient)) {
        if (patient.email)
          await save(patientId, entry, {
            ...entry,
            consent: false,
            invalidated: true,
          });
        return "needs-consent";
      }
      return (await observe(patientId, entry, patient)).status;
    }
    if (!patient.email) return "needs-consent";
    const sameAddress = matches(entry, patient) && !entry.invalidated;
    if (!entry?.consent || !sameAddress) {
      entry = await save(patientId, entry, {
        ...(sameAddress
          ? entry
          : {
              subject: patient.subject,
              username: patient.username,
              recipientSha256: fingerprint(patient.email),
              topicArn: `${topicPrefix}${randomUUID()}`,
              state: "reserved",
            }),
        consent: true,
        consentAt: new Date().toISOString(),
      });
      if (!entry) return "retry";
    }
    if (entry.state !== "reserved") {
      const expired =
        ["subscribing", "pending"].includes(entry.state) &&
        Date.now() - entry.subscribeAttemptAt >= snsConfirmationWindowMs;
      if (!expired || (await inspect(entry, patient.email)).status !== "empty")
        return (await observe(patientId, entry, patient)).status;
    }

    // CreateTopic retries reuse the reserved opaque name. Claim Subscribe
    // durably before sending so an ambiguous response cannot send twice.
    await sns.ensureTopic(entry.topicArn);
    const [existing, latestPatient] = await Promise.all([
      inspect(entry, patient.email),
      identity.current(entry.subject, entry.username, patientId),
    ]);
    if (!latestPatient || !matches(entry, latestPatient))
      return "needs-consent";
    if (existing.status !== "empty") return "blocked";
    const claimed = await save(patientId, entry, {
      ...entry,
      state: "subscribing",
      subscribeAttemptAt: Date.now(),
    });
    if (!claimed) return "retry";
    if (!(await current(patientId, claimed))) return "retry";
    await sns.subscribe(entry.topicArn, latestPatient.email);
    await save(patientId, claimed, { ...claimed, state: "pending" });
    return "pending";
  }

  async function current(patientId, entry) {
    const latest = await load(patientId);
    return latest?.consent === true && latest.revision === entry.revision;
  }

  async function recipient(patientId, readyAt) {
    const entry = await load(patientId);
    if (
      !entry?.consent ||
      entry.consentAt >= readyAt ||
      entry.state === "reserved"
    )
      return undefined;
    const patient = await identity.current(
      entry.subject,
      entry.username,
      patientId,
    );
    if (!patient || !matches(entry, patient)) {
      if (patient?.email)
        await save(patientId, entry, {
          ...entry,
          consent: false,
          invalidated: true,
        });
      return undefined;
    }
    const verified = await observe(patientId, entry, patient);
    return verified.entry;
  }

  return { preferences, recipient, current };
}

const reply = (statusCode, body) => ({
  statusCode,
  headers: { "content-type": "application/json", "cache-control": "no-store" },
  body: JSON.stringify(body),
});

export async function handleEmailPreferences(event, env, services) {
  if (
    event.version !== "2.0" ||
    event.routeKey !== `POST ${emailPreferencesRoute}` ||
    event.rawPath !== emailPreferencesRoute ||
    event.requestContext?.http?.method !== "POST" ||
    event.rawQueryString ||
    event.isBase64Encoded ||
    !env.REPORT_EMAIL_API_ID ||
    event.requestContext.apiId !== env.REPORT_EMAIL_API_ID
  )
    return reply(404, { error: "Unknown operation" });
  if (env.ENABLE_REPORT_EMAIL_ENROLLMENT !== "true")
    return reply(503, { error: "Operation unavailable" });
  const role = /^arn:aws:iam::(\d{12}):role\/(?:[^/]+\/)*([^/]+)$/.exec(
    env.REPORT_EMAIL_INVOKER_ROLE_ARN ?? "",
  );
  const caller = event.requestContext.authorizer?.iam?.userArn;
  if (
    !role ||
    !caller?.startsWith(`arn:aws:sts::${role[1]}:assumed-role/${role[2]}/`)
  )
    return reply(403, { error: "Access denied" });
  let input;
  try {
    if (typeof event.body !== "string" || Buffer.byteLength(event.body) > 512)
      throw new Error();
    input = JSON.parse(event.body);
    if (
      typeof input?.patientId !== "string" ||
      !uuid.test(input.patientId) ||
      !["status", "enable", "disable"].includes(input.action) ||
      Object.keys(input).length !== (input.action === "enable" ? 3 : 2) ||
      (input.action === "enable" && input.consent !== true)
    )
      throw new Error();
  } catch {
    return reply(400, { error: "Invalid preference request" });
  }
  try {
    const { identity, enrollment, close } = await services();
    try {
      const patient = await identity.authenticate(
        event.headers?.["x-dms-cognito-access-token"],
        input.patientId,
      );
      if (!patient) return reply(403, { error: "Access denied" });
      const status = await enrollment.preferences(
        input.patientId,
        patient,
        input.action,
      );
      return reply(200, { status });
    } finally {
      close();
    }
  } catch {
    return reply(503, { error: "Operation unavailable" });
  }
}
