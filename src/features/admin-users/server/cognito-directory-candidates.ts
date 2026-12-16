import "server-only";

import { DIRECTORY_BATCH_SIZE } from "../admin-user-types";
import { trackDirectoryToken } from "./admin-user-reference";
import type { getDirectoryCognito } from "./cognito-admin";

export const DIRECTORY_READ_DEADLINE_MS = 6_000;
export const DIRECTORY_GROUP_CONCURRENCY = 4;
const MAX_PROVIDER_PAGES = 4;

type Cognito = NonNullable<ReturnType<typeof getDirectoryCognito>>;
type Account = Extract<
  Awaited<ReturnType<Cognito["list"]>>,
  { status: "ready" }
>["accounts"][number];

function removeAmbiguousBindings(accounts: Account[]) {
  const subjects = new Set<string>();
  const usernames = new Set<string>();
  const duplicates = new Set<string>();
  for (const { identity } of accounts) {
    if (!identity) continue;
    if (subjects.has(identity.sub)) duplicates.add(identity.sub);
    if (usernames.has(identity.username)) duplicates.add(identity.username);
    subjects.add(identity.sub);
    usernames.add(identity.username);
  }
  return accounts.map((account) => {
    const identity = account.identity;
    return identity &&
      (duplicates.has(identity.sub) || duplicates.has(identity.username))
      ? { ...account, identity: null }
      : account;
  });
}

export async function readDirectoryCandidates(
  cognito: Pick<Cognito, "list">,
  state: { token: string; recent: string[] } | undefined,
  signal: AbortSignal,
) {
  const accounts: Account[] = [];
  let token = state?.token;
  let recent = state?.recent ?? [];
  // Consume complete provider pages, requesting only the remaining capacity.
  for (
    let page = 0;
    page < MAX_PROVIDER_PAGES && accounts.length < DIRECTORY_BATCH_SIZE;
    page++
  ) {
    const result = await cognito.list(
      DIRECTORY_BATCH_SIZE - accounts.length,
      token,
      signal,
    );
    if (result.status !== "ready") return result;
    accounts.push(...result.accounts);
    token = result.next;
    if (!token) break;
    const updated = trackDirectoryToken(token, recent);
    if (!updated)
      return { status: "unavailable", code: "repeated-token" } as const;
    recent = updated;
  }
  return {
    status: "ready",
    accounts: removeAmbiguousBindings(accounts),
    next: token ? { token, recent } : undefined,
  } as const;
}

export async function withDirectoryDeadline<T>(
  work: () => Promise<T>,
  signal: AbortSignal,
): Promise<T> {
  signal.throwIfAborted();
  let abort: (() => void) | undefined;
  try {
    const deadline = new Promise<never>((_, reject) => {
      abort = () => reject(signal.reason);
      signal.addEventListener("abort", abort, { once: true });
    });
    return await Promise.race([work(), deadline]);
  } finally {
    if (abort) signal.removeEventListener("abort", abort);
  }
}
