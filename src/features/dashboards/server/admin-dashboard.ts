import { reportServerError } from "@/server/report-server-error";
import "server-only";

import { count } from "drizzle-orm";
import { careAssignments } from "@/db/schema/care-assignments";
import { getAssignmentAdminAccess } from "@/features/care-assignments/server/assignment-admin-access";

export async function readAdminDashboard() {
  try {
    const access = await getAssignmentAdminAccess();
    if (access.status !== "allowed" || access.role !== "ADMIN")
      return undefined;
    const { db } = await import("@/db");
    const rows = await db
      .select({ status: careAssignments.status, total: count() })
      .from(careAssignments)
      .groupBy(careAssignments.status);
    const totals = { ACTIVE: 0, PENDING: 0, REVOKED: 0 };
    for (const { status, total } of rows) totals[status] = total;
    return totals;
  } catch (error) {
    reportServerError("Load administration dashboard failed", error);
    return undefined;
  }
}
