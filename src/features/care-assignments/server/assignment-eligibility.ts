import "server-only";

import {
  type DirectoryIdentity,
  getDirectoryCognito,
} from "@/features/admin-users/server/cognito-admin";
import { DIRECTORY_GROUP_CONCURRENCY } from "@/features/admin-users/server/cognito-directory-candidates";
import { emailSchema } from "@/features/auth/schemas/email-schema";
import type { AssignmentEligibility } from "../assignment-types";
import type { AssignmentAccountCandidate } from "./assignment-repository";

type ExpectedRole = "PATIENT" | "DOCTOR" | "NUTRITIONIST" | "PROVIDER";

export async function eligibleAssignmentAccounts<
  T extends AssignmentAccountCandidate,
>(candidates: readonly T[], expectedRole: ExpectedRole, signal: AbortSignal) {
  const eligible = [];
  for (
    let offset = 0;
    offset < candidates.length;
    offset += DIRECTORY_GROUP_CONCURRENCY
  ) {
    signal.throwIfAborted();
    const batch = candidates.slice(
      offset,
      offset + DIRECTORY_GROUP_CONCURRENCY,
    );
    const checks = await Promise.all(
      batch.map((candidate) =>
        checkAssignmentEligibility(candidate, expectedRole, signal),
      ),
    );
    for (const [index, candidate] of batch.entries()) {
      const check = checks[index];
      if (check?.status === "unavailable") return null;
      if (check?.status === "eligible" && candidate.subject)
        eligible.push({
          candidate: { ...candidate, subject: candidate.subject },
          role: check.role,
        });
    }
  }
  return eligible;
}

export async function checkAssignmentEligibility(
  candidate: AssignmentAccountCandidate | undefined,
  expectedRole: ExpectedRole,
  signal = AbortSignal.timeout(6_000),
): Promise<AssignmentEligibility> {
  if (!candidate?.subject) return { status: "missing-account" };
  try {
    const cognito = getDirectoryCognito();
    if (!cognito) return { status: "unavailable" };
    const discovery = await cognito.findBySubject(candidate.subject, signal);
    if (discovery.status === "not-found") return { status: "missing-account" };
    if (discovery.status === "ambiguous")
      return { status: "ambiguous-account" };
    if (discovery.status !== "ready") return { status: "unavailable" };

    return await verifyAssignmentIdentity(
      cognito,
      discovery.identity,
      expectedRole,
      signal,
    );
  } catch {
    return { status: "unavailable" };
  }
}

export async function verifyAssignmentIdentity(
  cognito: Pick<
    NonNullable<ReturnType<typeof getDirectoryCognito>>,
    "verifyIdentity" | "role"
  >,
  identity: DirectoryIdentity,
  expectedRole: ExpectedRole,
  signal: AbortSignal,
): Promise<AssignmentEligibility> {
  const confirmed = await cognito.verifyIdentity(identity, signal);
  if (confirmed.status === "not-found") return { status: "missing-account" };
  if (confirmed.status === "identity-mismatch")
    return { status: "ambiguous-account" };
  if (
    confirmed.status !== "ready" ||
    confirmed.account.enabled === "unavailable"
  )
    return { status: "unavailable" };
  const { account } = confirmed;
  if (account.enabled === "enabled" && account.confirmation === "UNKNOWN")
    return { status: "unavailable" };
  if (account.enabled !== "enabled" || account.confirmation !== "CONFIRMED")
    return { status: "ineligible" };
  if (account.emailVerification === "unverified")
    return { status: "ineligible" };
  if (
    account.emailVerification !== "verified" ||
    !emailSchema.safeParse(account.email).success
  )
    return { status: "unavailable" };

  const role = await cognito.role(identity.username, signal);
  if (role === "unavailable") return { status: "unavailable" };
  if (role === "conflicting") return { status: "ambiguous-account" };
  if (expectedRole === "PROVIDER") {
    return role === "DOCTOR" || role === "NUTRITIONIST"
      ? { status: "eligible", role }
      : { status: "ineligible" };
  }
  return role === expectedRole
    ? { status: "eligible", role }
    : { status: "ineligible" };
}
