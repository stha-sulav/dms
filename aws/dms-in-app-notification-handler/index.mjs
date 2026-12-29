import { readFile } from "node:fs/promises";
import {
  notificationTopicName,
  parseNotificationEnvelope,
} from "../task2-shared/notification-events.mjs";
import { useCognitoRecipients } from "./recipients.mjs";

const loadEvent = `
  SELECT id, event_type, user_id, assignment_id, onboarding_role, onboarding_name, occurred_at
  FROM public.notification_outbox
  WHERE id = $1 AND event_type = $2 AND attempt_id = $3
    AND delivered_at IS NULL AND exhausted_at IS NULL
`;
const assignmentQuery = `
  SELECT assignment.status, assignment.care_scope, patient.id AS patient_id,
    provider.id AS provider_id,
    patient.cognito_sub AS patient_sub, provider.cognito_sub AS provider_sub
  FROM public.care_assignments AS assignment
  JOIN public.patient_profiles AS profile ON profile.id = assignment.patient_id
  JOIN public.users AS patient ON patient.id = profile.user_id
  JOIN public.users AS provider ON provider.id = assignment.provider_id
  WHERE assignment.id = $1
`;
const linkedAccountsQuery = `
  SELECT id, cognito_sub AS sub FROM public.users
  WHERE cognito_sub IS NOT NULL ORDER BY id
`;

async function resolveAdmins(recipients, accounts) {
  const eligible = [];
  const batchSize = 5;
  for (let offset = 0; offset < accounts.length; offset += batchSize) {
    const matches = await Promise.all(
      accounts
        .slice(offset, offset + batchSize)
        .map(async (account) =>
          (await recipients.admin(account.sub)) ? account : null,
        ),
    );
    eligible.push(...matches.filter(Boolean));
  }
  return eligible;
}

function assignmentParties(event, assignment) {
  const doctor = event.event_type.startsWith("PATIENT_DOCTOR_");
  const revoked = event.event_type.endsWith("_REVOKED");
  if (
    !assignment ||
    assignment.care_scope !== (doctor ? "MEDICAL" : "NUTRITION") ||
    (assignment.status !== "REVOKED" &&
      (revoked || assignment.status !== "ACTIVE"))
  )
    throw new Error("Unconfirmed assignment transition");
  return [
    { id: assignment.patient_id, sub: assignment.patient_sub, role: "PATIENT" },
    {
      id: assignment.provider_id,
      sub: assignment.provider_sub,
      role: doctor ? "DOCTOR" : "NUTRITIONIST",
    },
  ];
}

function notificationContent(event) {
  if (event.event_type === "USER_FIRST_LOGIN") {
    const role = {
      PATIENT: "Patient",
      DOCTOR: "Doctor",
      NUTRITIONIST: "Nutritionist",
    }[event.onboarding_role];
    if (!role || !event.onboarding_name)
      throw new Error("Unconfirmed onboarding event");
    return [
      "New user signed in",
      `${event.onboarding_name} (${role}) completed their first sign-in.`,
    ];
  }
  const role = event.event_type.startsWith("PATIENT_DOCTOR_")
    ? "Doctor"
    : "Nutritionist";
  return event.event_type.endsWith("_REVOKED")
    ? [
        `${role} assignment ended`,
        `A ${role.toLowerCase()} assignment on your care team ended.`,
      ]
    : [
        `${role} assigned`,
        `A ${role.toLowerCase()} assignment on your care team became active.`,
      ];
}

export async function deliverEvent(db, recipients, envelope) {
  const binding = [envelope.eventId, envelope.type, envelope.attemptId];
  const {
    rows: [event],
  } = await db.query(loadEvent, binding);
  if (!event) return { status: "ignored" };

  let linkedAccounts;
  let intendedRecipients;
  if (event.event_type === "USER_FIRST_LOGIN") {
    ({ rows: linkedAccounts } = await db.query(linkedAccountsQuery));
    intendedRecipients = await resolveAdmins(recipients, linkedAccounts);
  } else {
    const {
      rows: [assignment],
    } = await db.query(assignmentQuery, [event.assignment_id]);
    const parties = assignmentParties(event, assignment);
    const eligible = await Promise.all(
      parties.map(async ({ sub, role }) =>
        (await recipients.careParty(sub, role)) ? sub : null,
      ),
    );
    intendedRecipients = parties.filter(({ sub }) => eligible.includes(sub));
  }

  const [title, message] = notificationContent(event);
  // Cognito lookups happen outside the transaction. The second read locks
  // this attempt and prevents stale deliveries from committing after a retry.
  await db.query("BEGIN");
  try {
    const {
      rows: [locked],
    } = await db.query(`${loadEvent} FOR UPDATE`, binding);
    if (!locked) {
      await db.query("COMMIT");
      return { status: "ignored" };
    }
    if (event.assignment_id) {
      const {
        rows: [assignment],
      } = await db.query(assignmentQuery, [event.assignment_id]);
      const current = assignmentParties(event, assignment);
      if (
        intendedRecipients.some(
          (recipient) =>
            !current.some(
              ({ id, sub, role }) =>
                id === recipient.id &&
                sub === recipient.sub &&
                role === recipient.role,
            ),
        )
      )
        throw new Error("Recipient mapping changed");
    } else {
      const { rows: current } = await db.query(linkedAccountsQuery);
      if (
        current.length !== linkedAccounts.length ||
        current.some(
          ({ id, sub }, index) =>
            id !== linkedAccounts[index].id ||
            sub !== linkedAccounts[index].sub,
        )
      )
        throw new Error("Linked accounts changed");
    }
    const {
      rows: [delivery],
    } = await db.query(
      `
      WITH recipients AS (
        SELECT id FROM public.users
        WHERE (id, cognito_sub) IN (SELECT * FROM unnest($7::uuid[], $6::uuid[]))
      ), written AS (
        INSERT INTO public.notifications
          (user_id, type, title, message, status, deduplication_key, scheduled_at, sent_at, created_at)
        SELECT id, 'SYSTEM', $1, $2, 'SENT', 'dms-app:' || $3 || ':' || $4::text || ':' || id::text,
               $5::timestamptz, clock_timestamp(), $5::timestamptz
        FROM recipients
        ON CONFLICT (deduplication_key) DO NOTHING
        RETURNING id
      )
      SELECT (SELECT count(*)::int FROM recipients) AS matched,
             (SELECT count(*)::int FROM written) AS inserted
    `,
      [
        title,
        message,
        event.event_type,
        event.id,
        event.occurred_at,
        intendedRecipients.map(({ sub }) => sub),
        intendedRecipients.map(({ id }) => id),
      ],
    );
    if (delivery.matched !== intendedRecipients.length)
      throw new Error("Recipient mapping changed");
    await db.query(
      `
      UPDATE public.notification_outbox
      SET delivered_at = clock_timestamp(), published_at = coalesce(published_at, clock_timestamp()),
          last_failure = NULL
      WHERE id = $1
    `,
      [event.id],
    );
    await db.query("COMMIT");
    return { status: "delivered", inserted: delivery.inserted };
  } catch {
    await db.query("ROLLBACK").catch(() => {});
    throw new Error("Application notification transaction failed");
  }
}

export function createHandler(env, withServices) {
  return async (input) => {
    if (env.DMS_NOTIFICATION_HANDLER_ENABLED !== "true")
      return { status: "disabled" };
    const account = env.DMS_NOTIFICATION_ACCOUNT_ID;
    const topic = `arn:aws:sns:us-east-1:${account}:${notificationTopicName}`;
    if (
      !/^\d{12}$/.test(account ?? "") ||
      env.DMS_NOTIFICATION_TOPIC_ARN !== topic
    )
      throw new Error("Invalid application notification configuration");
    const record = input?.Records?.[0];
    if (
      !Array.isArray(input?.Records) ||
      input.Records.length !== 1 ||
      record?.EventSource !== "aws:sns" ||
      record.Sns?.Type !== "Notification" ||
      record.Sns.TopicArn !== topic
    )
      return { status: "ignored" };
    const event = parseNotificationEnvelope(record.Sns.Message);
    if (!event) return { status: "ignored" };
    try {
      return await withServices((db, recipients) =>
        deliverEvent(db, recipients, event),
      );
    } catch {
      // AWS exceptions and pg errors can include account or query details.
      throw new Error("Application notification delivery unavailable");
    }
  };
}

export const handler = createHandler(process.env, async (deliver) => {
  const env = process.env;
  if (
    !env.DB_HOST ||
    !env.DB_NAME ||
    !env.DB_USER ||
    !env.DB_PASSWORD ||
    !env.DMS_RDS_CA_FILE ||
    !/^us-east-1_[a-zA-Z0-9]+$/.test(env.COGNITO_USER_POOL_ID ?? "")
  )
    throw new Error("Missing application notification services configuration");
  const [{ default: pg }, commands, ca] = await Promise.all([
    import("pg"),
    import("@aws-sdk/client-cognito-identity-provider"),
    readFile(env.DMS_RDS_CA_FILE, "utf8"),
  ]);
  const db = new pg.Client({
    host: env.DB_HOST,
    port: Number(env.DB_PORT || 5432),
    database: env.DB_NAME,
    user: env.DB_USER,
    password: env.DB_PASSWORD,
    ssl: { ca, rejectUnauthorized: true, minVersion: "TLSv1.2" },
    connectionTimeoutMillis: 5_000,
    statement_timeout: 5_000,
    query_timeout: 6_000,
  });
  db.on("error", () => {});
  const cognito = new commands.CognitoIdentityProviderClient({
    region: "us-east-1",
    maxAttempts: 1,
  });
  const lifetime = AbortSignal.timeout(95_000);
  const recipients = useCognitoRecipients(
    (command) =>
      cognito.send(command, {
        abortSignal: AbortSignal.any([lifetime, AbortSignal.timeout(3_000)]),
      }),
    commands,
    env.COGNITO_USER_POOL_ID,
  );
  try {
    await db.connect();
    return await deliver(db, recipients);
  } finally {
    cognito.destroy();
    await db.end().catch(() => {});
  }
});
