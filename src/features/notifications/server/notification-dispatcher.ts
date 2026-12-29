import "server-only";

import { sql } from "drizzle-orm";

const RECOVERY_INTERVAL_MS = 5_000;
const MAX_EVENTS_PER_DRAIN = 8;
const CONTINUATION_DELAY_MS = 25;

type Attempt = {
  eventId: string;
  attemptId: string;
  type: string;
};

export async function dispatchOne(
  publish?: typeof import("@/server/aws/task2-api").publishNotificationAttempt,
) {
  const { db } = await import("@/db");
  // next_attempt_at is both the dispatch lease and the receipt deadline.
  const exhausted = await db.execute(sql`
    WITH expired AS (
      SELECT id FROM public.notification_outbox
      WHERE delivered_at IS NULL AND exhausted_at IS NULL
        AND next_attempt_at <= now() AND attempts = 8
      ORDER BY next_attempt_at, id
      LIMIT 25 FOR UPDATE SKIP LOCKED
    )
    UPDATE public.notification_outbox AS event
    SET exhausted_at = now(), last_failure = coalesce(last_failure, 'delivery-unconfirmed')
    FROM expired WHERE event.id = expired.id RETURNING event.id
  `);
  if (exhausted.rows.length)
    console.warn("Notification events require review", {
      count: exhausted.rows.length,
    });

  const {
    rows: [attempt],
  } = await db.execute<Attempt>(sql`
    WITH due AS (
      SELECT id FROM public.notification_outbox
      WHERE delivered_at IS NULL AND exhausted_at IS NULL
        AND next_attempt_at <= now() AND attempts < 8
      ORDER BY next_attempt_at, id
      LIMIT 1 FOR UPDATE SKIP LOCKED
    )
    UPDATE public.notification_outbox AS event
    SET attempt_id = gen_random_uuid(), attempts = attempts + 1,
        next_attempt_at = now() + interval '4 minutes' * power(2, least(attempts, 4))
          + random() * interval '15 seconds',
        published_at = NULL, last_failure = NULL
    FROM due WHERE event.id = due.id
    RETURNING event.id AS "eventId", attempt_id AS "attemptId", event_type AS type
  `);
  if (!attempt) return false;

  let accepted = false;
  try {
    const send =
      publish ??
      (await import("@/server/aws/task2-api")).publishNotificationAttempt;
    await send({ version: 1, ...attempt });
    accepted = true;
  } catch {
    console.warn("Notification publication unconfirmed");
  }
  await db.execute(sql`
    UPDATE public.notification_outbox
    SET published_at = CASE WHEN ${accepted} THEN clock_timestamp() ELSE NULL END,
        last_failure = CASE WHEN ${accepted} THEN NULL ELSE 'publish-unconfirmed' END
    WHERE id = ${attempt.eventId} AND attempt_id = ${attempt.attemptId}
      AND delivered_at IS NULL AND exhausted_at IS NULL
  `);
  return true;
}

export function createNotificationDispatcher(dispatch = dispatchOne) {
  const enabled = () =>
    process.env.DMS_NOTIFICATION_DISPATCH_ENABLED === "true";
  let timer: ReturnType<typeof setTimeout> | undefined;
  let running = false;
  let wakeRequested = false;

  function schedule(delay: number) {
    if (timer !== undefined) clearTimeout(timer);
    timer = setTimeout(() => void drain(), delay);
    timer.unref();
  }

  async function drain() {
    timer = undefined;
    wakeRequested = false;
    if (!enabled()) return;
    running = true;
    let processed = 0;
    try {
      while (
        enabled() &&
        processed < MAX_EVENTS_PER_DRAIN &&
        (await dispatch())
      ) {
        processed++;
      }
    } catch {
      console.warn("Notification dispatcher temporarily unavailable");
    } finally {
      running = false;
      if (enabled()) {
        schedule(
          wakeRequested
            ? 0
            : processed === MAX_EVENTS_PER_DRAIN
              ? CONTINUATION_DELAY_MS
              : RECOVERY_INTERVAL_MS,
        );
      }
    }
  }

  return {
    start() {
      if (enabled() && !running && timer === undefined)
        schedule(RECOVERY_INTERVAL_MS);
    },
    wake() {
      if (!enabled() || wakeRequested) return;
      wakeRequested = true;
      if (!running) schedule(0);
    },
  };
}

// Instrumentation and request handlers can load separate Next.js bundles.
const server = globalThis as typeof globalThis & {
  dmsNotificationDispatcher?: ReturnType<typeof createNotificationDispatcher>;
};
server.dmsNotificationDispatcher ??= createNotificationDispatcher();
const dispatcher = server.dmsNotificationDispatcher;

export const startNotificationDispatcher = dispatcher.start;
export const wakeNotificationDispatcher = dispatcher.wake;
