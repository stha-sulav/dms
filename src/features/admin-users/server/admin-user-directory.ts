import "server-only";

import { randomUUID } from "node:crypto";
import { z } from "zod";
import { getPermissionAccess } from "@/features/authorization/server/authorization";
import { directoryPhotoUrl } from "@/features/users/server/profile-photo-display";
import { readSessionKey } from "@/server/config/session-config";
import type {
  AccountRole,
  DirectoryAccount,
  DirectoryFilters,
  DirectoryResult,
} from "../admin-user-types";
import { provisioningLabel } from "../professional-provisioning-labels";
import { accountAccessControl } from "./account-access";
import { findProfilesBySubjects } from "./admin-user-profile-repository";
import { directoryReferences } from "./admin-user-reference";
import { getDirectoryCognito } from "./cognito-admin";
import {
  DIRECTORY_GROUP_CONCURRENCY,
  DIRECTORY_READ_DEADLINE_MS,
  readDirectoryCandidates,
  withDirectoryDeadline,
} from "./cognito-directory-candidates";
import { professionalProvisioningEnabled } from "./professional-provisioning";
import { lookupProfessionalOperations } from "./professional-provisioning-repository";

const filterSchema = z.strictObject({
  search: z.string().trim().max(255).toLowerCase(),
  role: z.enum(["all", "PATIENT", "DOCTOR", "NUTRITIONIST", "ADMIN", "issues"]),
  enabled: z.enum(["all", "enabled", "suspended"]),
});

type Cognito = NonNullable<ReturnType<typeof getDirectoryCognito>>;
type ProviderPage = Extract<
  Awaited<ReturnType<Cognito["list"]>>,
  { status: "ready" }
>;
type Account = ProviderPage["accounts"][number];
type Profile = Awaited<ReturnType<typeof findProfilesBySubjects>>[number];
type Denied = Exclude<
  Awaited<ReturnType<typeof getPermissionAccess>>,
  { status: "allowed" }
>;

async function directoryAccess() {
  const access = await getPermissionAccess("users:manage");
  if (access.status !== "allowed") return access;
  const cognito = getDirectoryCognito();
  const key = readSessionKey();
  if (!cognito || !key) return { status: "unavailable" } as const;
  const actor = access.identity.sub.toLowerCase();
  return {
    status: "allowed",
    actor,
    cognito,
    references: directoryReferences({
      key,
      actor,
      pool: cognito.pool,
    }),
  } as const;
}

function dependencyFailure(
  reason: "accounts" | "profiles" | "roles",
  code: string,
) {
  const incident = randomUUID();
  console.warn("Admin user directory unavailable", { reason, code, incident });
  return { status: "unavailable", reason, incident } as const;
}

async function profilesFor(accounts: readonly Account[], signal: AbortSignal) {
  try {
    const subjects = accounts.flatMap(({ identity }) =>
      identity ? [identity.sub] : [],
    );
    const profiles = await withDirectoryDeadline(
      () => findProfilesBySubjects(subjects),
      signal,
    );
    return new Map(profiles.map((profile) => [profile.sub, profile]));
  } catch {
    return null;
  }
}

function project(
  account: Account,
  role: AccountRole,
  profiles: Map<string | null, Profile> | null,
  reference: string | null,
): DirectoryAccount {
  const profile = account.identity && profiles?.get(account.identity.sub);
  const profileState =
    !profiles || !account.identity
      ? "unavailable"
      : profile
        ? "present"
        : "missing";
  let onboarding: DirectoryAccount["onboarding"] = "not-applicable";
  if (role === "PATIENT") {
    if (profileState === "unavailable") onboarding = "unavailable";
    else if (!profile || !profile.hasPatientProfile)
      onboarding = "profile-missing";
    else onboarding = profile.onboardingComplete ? "complete" : "pending";
  } else if (
    role === "unavailable" ||
    role === "conflicting" ||
    role === "missing"
  ) {
    onboarding = "unavailable";
  }
  return {
    name: profile ? profile.name : account.name,
    email: account.email,
    role,
    enabled: account.enabled,
    confirmation: account.confirmation,
    emailVerification: account.emailVerification,
    createdAt: account.createdAt,
    profile: profileState,
    onboarding,
    reference,
  };
}

export async function listUsers(
  input: unknown,
  cursor?: unknown,
): Promise<
  | { status: "authorized"; filters: DirectoryFilters; result: DirectoryResult }
  | { status: "invalid-filters" }
  | Denied
> {
  const access = await directoryAccess();
  if (access.status !== "allowed") return access;
  const parsed = filterSchema.safeParse(input);
  if (!parsed.success) return { status: "invalid-filters" };
  return {
    status: "authorized",
    filters: parsed.data,
    result: await listDirectory(access, parsed.data, cursor),
  };
}

async function listDirectory(
  {
    cognito,
    references,
  }: Extract<
    Awaited<ReturnType<typeof directoryAccess>>,
    { status: "allowed" }
  >,
  filters: DirectoryFilters,
  cursor: unknown,
): Promise<DirectoryResult> {
  const binding = JSON.stringify([
    filters.search,
    filters.role,
    filters.enabled,
  ]);
  const state =
    cursor === undefined ? undefined : references.openCursor(cursor, binding);
  if (cursor !== undefined && !state) return { status: "invalid-cursor" };

  const deadline = AbortSignal.timeout(DIRECTORY_READ_DEADLINE_MS);
  const page = await readDirectoryCandidates(cognito, state, deadline);
  if (page.status === "invalid-cursor") return page;
  if (page.status === "unavailable")
    return dependencyFailure("accounts", page.code);
  const enabledMatches = page.accounts.filter(
    (account) =>
      filters.enabled === "all" || account.enabled === filters.enabled,
  );
  const profiles = await profilesFor(enabledMatches, deadline);
  const matches = enabledMatches.filter((account) => {
    const name = account.identity && profiles?.get(account.identity.sub)?.name;
    return (
      !filters.search ||
      account.email?.toLowerCase().includes(filters.search) ||
      (name ?? account.name)?.toLowerCase().includes(filters.search)
    );
  });
  if (
    !profiles &&
    filters.search &&
    enabledMatches.some(
      (account) =>
        account.identity &&
        !account.email?.toLowerCase().includes(filters.search),
    )
  )
    return dependencyFailure("profiles", "lookup-failed");

  const provisioning = professionalProvisioningEnabled()
    ? await lookupProfessionalOperations(
        cognito.pool,
        matches.flatMap(({ identity }) => (identity ? [identity.sub] : [])),
      ).catch(() => [])
    : [];
  const provisioningBySubject = new Map(
    provisioning.map((record) => [record.cognitoSub, record]),
  );
  const rows: DirectoryAccount[] = [];
  for (
    let index = 0;
    index < matches.length;
    index += DIRECTORY_GROUP_CONCURRENCY
  ) {
    const batch = await Promise.all(
      matches
        .slice(index, index + DIRECTORY_GROUP_CONCURRENCY)
        .map(async (account) => {
          const identity = account.identity;
          const role = identity
            ? await cognito.role(identity.username, deadline)
            : "unavailable";
          const row = project(
            account,
            role,
            profiles,
            identity ? references.sealAccount(identity) : null,
          );
          const profile = identity && profiles?.get(identity.sub);
          if (profile)
            row.photoUrl = await directoryPhotoUrl(
              profile.userId,
              account.picture,
              profile.photoKey,
            );
          const operation = identity && provisioningBySubject.get(identity.sub);
          if (operation && operation.cognitoUsername === identity?.username) {
            row.provisioning = {
              id: operation.id,
              label:
                row.emailVerification === "verified" &&
                !operation.reviewRequired
                  ? "Email verified"
                  : provisioningLabel(operation),
            };
          }
          return row;
        }),
    );
    if (
      filters.role !== "all" &&
      batch.some((row) => row.reference && row.role === "unavailable")
    )
      return dependencyFailure("roles", "group-lookup-failed");
    rows.push(
      ...batch.filter(
        (row) =>
          filters.role === "all" ||
          row.role === filters.role ||
          (filters.role === "issues" &&
            (row.role === "missing" ||
              row.role === "conflicting" ||
              !row.reference)),
      ),
    );
  }

  return {
    status: "ready",
    rows,
    next: page.next ? references.sealCursor(page.next, binding) : null,
  };
}

export async function getUserDetail(reference: unknown) {
  const access = await directoryAccess();
  if (access.status !== "allowed") return access;
  if (typeof reference !== "string") return { status: "not-found" } as const;
  const identity = access.references.openAccount(reference);
  if (!identity) return { status: "not-found" } as const;

  const deadline = AbortSignal.timeout(DIRECTORY_READ_DEADLINE_MS);
  const result = await access.cognito.detail(identity, deadline);
  if (result.status === "not-found") return result;
  if (result.status === "unavailable") {
    const failure = dependencyFailure("accounts", result.code);
    return {
      status: "account-unavailable",
      incident: failure.incident,
    } as const;
  }
  const [role, profiles] = await Promise.all([
    access.cognito.role(identity.username, deadline),
    profilesFor([result.account], deadline),
  ]);
  return {
    status: "ready",
    account: project(result.account, role, profiles, null),
    accessControl: accountAccessControl(
      access.actor,
      identity,
      {
        role,
        enabled: result.account.enabled,
        updatedAt: result.account.updatedAt,
      },
      reference,
      access.references,
    ),
  } as const;
}
