"use server";

import { hasActionOrigin } from "@/features/auth/server/auth-action-origin";
import type { CareTeamPage } from "../care-team-types";
import { listMyCareTeam } from "./care-team-service";

export async function loadMyCareTeam(
  filters: unknown,
  cursor?: unknown,
): Promise<CareTeamPage> {
  if (!(await hasActionOrigin())) return { status: "forbidden" };
  return listMyCareTeam(filters, cursor);
}
