import "server-only";

import { randomUUID } from "node:crypto";
import { unstable_rethrow } from "next/navigation";
import { getDirectoryCognito } from "@/features/admin-users/server/cognito-admin";
import {
  DIRECTORY_GROUP_CONCURRENCY,
  DIRECTORY_READ_DEADLINE_MS,
  readDirectoryCandidates,
  withDirectoryDeadline,
} from "@/features/admin-users/server/cognito-directory-candidates";
import { directoryPhotoUrl } from "@/features/users/server/profile-photo-display";
import { reportServerError } from "@/server/report-server-error";
import type {
  AccountOption,
  AssignmentPage,
  AssignmentSummary,
} from "../admin-assignment-types";
import {
  directorySearchSchema,
  selectorSearchSchema,
} from "../schemas/assignment-schema";
import { getAssignmentAdminAccess } from "./assignment-admin-access";
import { verifyAssignmentIdentity } from "./assignment-eligibility";
import {
  ASSIGNMENT_PAGE_SIZE,
  findAssignmentPage,
  findSelectorProfiles,
} from "./assignment-query-repository";
import { assignmentReferences } from "./assignment-references";

type Cognito = NonNullable<ReturnType<typeof getDirectoryCognito>>;
type References = NonNullable<ReturnType<typeof assignmentReferences>>;

async function readAsAdmin<T>(
  action: "directory" | "selector",
  read: (refs: References, cognito: Cognito) => Promise<AssignmentPage<T>>,
): Promise<AssignmentPage<T>> {
  let actor: string | undefined;
  let result: AssignmentPage<T>;
  try {
    const access = await getAssignmentAdminAccess();
    if (access.status !== "allowed") result = { status: access.status };
    else if (access.role !== "ADMIN") result = { status: "forbidden" };
    else {
      actor = access.user.id;
      const cognito = getDirectoryCognito();
      const refs =
        cognito && assignmentReferences(access.identity.sub, cognito.pool);
      result =
        cognito && refs ? await read(refs, cognito) : { status: "unavailable" };
    }
  } catch (error) {
    unstable_rethrow(error);
    reportServerError("Load assignment directory failed", error);
    result = { status: "unavailable" };
  }
  if (result.status === "ready") return result;
  const operationId = randomUUID();
  console.info("Admin care assignment", {
    action,
    actor,
    outcome: result.status,
    operationId,
    timestamp: new Date().toISOString(),
  });
  return { ...result, operationId };
}

export function listAssignments(input: unknown, cursor?: unknown) {
  return readAsAdmin<AssignmentSummary>("directory", async (refs) => {
    const parsed = directorySearchSchema.safeParse(input);
    if (!parsed.success) return { status: "invalid-input" };
    const filters = parsed.data;
    const key =
      cursor === undefined
        ? undefined
        : refs.openDirectoryCursor(cursor, filters);
    if (cursor !== undefined && !key) return { status: "invalid-cursor" };
    const page = await findAssignmentPage(filters, key);
    const rows = page.slice(0, ASSIGNMENT_PAGE_SIZE);
    const last = rows.at(-1);
    const next =
      page.length > rows.length && last
        ? refs.sealDirectoryCursor(
            { assignedAt: last.assignedAt, id: last.id },
            filters,
          )
        : null;
    return { status: "ready", rows, next };
  });
}

export function listEligibleAssignmentAccounts(
  input: unknown,
  cursor?: unknown,
) {
  return readAsAdmin<AccountOption>("selector", async (refs, cognito) => {
    const parsed = selectorSearchSchema.safeParse(input);
    if (!parsed.success) return { status: "invalid-input" };
    const { role, search } = parsed.data;
    const state =
      cursor === undefined
        ? undefined
        : refs.openSelectorCursor(cursor, role, search);
    if (cursor !== undefined && !state) return { status: "invalid-cursor" };

    const signal = AbortSignal.timeout(DIRECTORY_READ_DEADLINE_MS);
    const page = await readDirectoryCandidates(cognito, state, signal);
    if (page.status !== "ready") return { status: page.status };
    const eligibleAccounts = page.accounts.flatMap((account) =>
      account.identity &&
      account.enabled !== "suspended" &&
      account.emailVerification !== "unverified" &&
      account.confirmation === "CONFIRMED"
        ? [{ ...account, identity: account.identity }]
        : [],
    );
    const identities = eligibleAccounts.map(({ identity }) => identity);
    const profiles = await withDirectoryDeadline(
      () => findSelectorProfiles(identities.map(({ sub }) => sub)),
      signal,
    );
    const bySubject = new Map(
      profiles.map((profile) => [profile.subject, profile]),
    );
    const candidates = eligibleAccounts.flatMap((account) => {
      const { identity } = account;
      const profile = bySubject.get(identity.sub);
      const id =
        role === "PATIENT" ? profile?.patientProfileId : profile?.userId;
      const matches =
        profile?.name.toLowerCase().includes(search) ||
        account.email?.toLowerCase().includes(search);
      return profile && id && matches
        ? [{ identity, account, profile, name: profile.name, id }]
        : [];
    });

    const rows: AccountOption[] = [];
    for (
      let offset = 0;
      offset < candidates.length;
      offset += DIRECTORY_GROUP_CONCURRENCY
    ) {
      const batch = candidates.slice(
        offset,
        offset + DIRECTORY_GROUP_CONCURRENCY,
      );
      const eligibility = await Promise.all(
        batch.map(({ identity }) =>
          verifyAssignmentIdentity(cognito, identity, role, signal),
        ),
      );
      if (eligibility.some((result) => result.status === "unavailable"))
        return { status: "unavailable" };
      for (const [index, candidate] of batch.entries()) {
        if (eligibility[index]?.status === "eligible")
          rows.push({
            name: candidate.name,
            email: candidate.account.email,
            photoUrl: await directoryPhotoUrl(
              candidate.profile.userId,
              candidate.account.picture,
              candidate.profile.photoKey,
            ),
            profileCode: candidate.id.slice(-8),
            reference: refs.sealSelection(
              { id: candidate.id, subject: candidate.identity.sub },
              role,
            ),
          });
      }
    }
    return {
      status: "ready",
      rows,
      next: page.next ? refs.sealSelectorCursor(page.next, role, search) : null,
    };
  });
}
