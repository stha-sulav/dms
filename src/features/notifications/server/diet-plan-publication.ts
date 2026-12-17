import "server-only";

import { sql } from "drizzle-orm";
import { notifications } from "@/db/schema/notifications";
import { notificationPreviews } from "../notification-previews";

type Transaction = Parameters<
  Parameters<typeof import("@/db").db.transaction>[0]
>[0];

export async function recordDietPlanPublication(
  tx: Transaction,
  planId: string,
  recipientId: string,
) {
  await tx
    .insert(notifications)
    .values({
      userId: recipientId,
      type: "DIET_PLAN_UPDATE",
      ...notificationPreviews.DIET_PLAN_UPDATE,
      status: "SENT",
      sentAt: sql`now()`,
      deduplicationKey: `diet-plan-published:${planId}`,
    })
    .onConflictDoNothing({ target: notifications.deduplicationKey });
}
