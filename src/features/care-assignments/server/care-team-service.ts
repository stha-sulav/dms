import "server-only";

import { unstable_rethrow } from "next/navigation";
import { z } from "zod";
import { protectedDirectoryReferences } from "@/features/admin-users/server/admin-user-reference";
import { getDirectoryCognito } from "@/features/admin-users/server/cognito-admin";
import {
  DIRECTORY_READ_DEADLINE_MS,
  withDirectoryDeadline,
} from "@/features/admin-users/server/cognito-directory-candidates";
import { getPermissionAccess } from "@/features/authorization/server/authorization";
import { directoryPhotoUrl } from "@/features/users/server/profile-photo-display";
import { readSessionKey } from "@/server/config/session-config";
import { reportServerError } from "@/server/report-server-error";
import type { CareTeamPage } from "../care-team-types";
import { eligibleAssignmentAccounts } from "./assignment-eligibility";
import { assignmentKeysetSchema } from "./assignment-references";
import { getProviderCareScope } from "./care-scope";
import {
  CARE_TEAM_PAGE_SIZE,
  findCareTeamCandidates,
  findCareTeamProfile,
  readEligibleCareTeam,
} from "./care-team-repository";

const careTeamFilters = z.strictObject({
  scope: z.enum(["ALL", "MEDICAL", "NUTRITION"]),
});
const CURSOR_TTL_MS = 10 * 60_000;

export async function listMyCareTeam(
  input: unknown = { scope: "ALL" },
  cursor?: unknown,
): Promise<CareTeamPage> {
  try {
    const access = await getPermissionAccess("care-team:view-own", {
      requireEnabled: true,
      requireVerifiedEmail: true,
    });
    if (access.status !== "allowed") return { status: access.status };
    if (access.role !== "PATIENT") return { status: "forbidden" };
    const parsed = careTeamFilters.safeParse(input);
    if (!parsed.success) return { status: "invalid-input" };
    const { scope } = parsed.data;

    const signal = AbortSignal.timeout(DIRECTORY_READ_DEADLINE_MS);
    const patient = { userId: access.user.id, subject: access.identity.sub };
    const profile = await withDirectoryDeadline(
      () => findCareTeamProfile(patient),
      signal,
    );
    if (!profile) return { status: "profile-missing" };

    const key = readSessionKey();
    const cognito = getDirectoryCognito();
    if (!key || !cognito) return { status: "unavailable" };
    const binding = JSON.stringify([
      access.role,
      patient.userId,
      profile.id,
      scope,
    ]);
    const references = protectedDirectoryReferences(
      { key, actor: patient.subject, pool: cognito.pool },
      "patient-care-team",
    );
    const position = assignmentKeysetSchema.safeParse(
      references.open(cursor, binding),
    ).data;
    if (cursor !== undefined && !position) return { status: "invalid-cursor" };

    const page = await withDirectoryDeadline(
      () => findCareTeamCandidates(patient, profile.id, scope, position),
      signal,
    );
    const inspected = page.slice(0, CARE_TEAM_PAGE_SIZE);
    const eligible = await eligibleAssignmentAccounts(
      inspected,
      "PROVIDER",
      signal,
    );
    if (!eligible) return { status: "unavailable" };
    const bindings = eligible.flatMap(({ candidate, role }) => {
      if (role === "PATIENT") return [];
      const careScope = getProviderCareScope(role);
      if (careScope !== candidate.careScope) return [];
      return [
        {
          id: candidate.id,
          userId: candidate.userId,
          subject: candidate.subject,
          careScope,
          role,
        },
      ];
    });
    const rows = await withDirectoryDeadline(
      () => readEligibleCareTeam(patient, profile.id, scope, bindings),
      signal,
    );
    const verified = new Map(
      bindings.map(({ id, role, careScope }) => [id, { role, careScope }]),
    );
    const last = inspected.at(-1);
    const next =
      last && page.length > inspected.length
        ? references.seal(
            { id: last.id, assignedAt: last.assignedAt },
            binding,
            CURSOR_TTL_MS,
          )
        : null;
    return {
      status: "ready",
      rows: await Promise.all(
        rows.flatMap(({ userId, photoKey, ...row }) => {
          const match = verified.get(row.id);
          return match
            ? [
                directoryPhotoUrl(userId, null, photoKey).then((photoUrl) => ({
                  ...row,
                  ...match,
                  ...(photoUrl ? { photoUrl } : {}),
                })),
              ]
            : [];
        }),
      ),
      next,
    };
  } catch (error) {
    unstable_rethrow(error);
    reportServerError("Load care team failed", error);
    return { status: "unavailable" };
  }
}
