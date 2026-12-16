"use server";

import { refresh } from "next/cache";
import { hasActionOrigin } from "@/features/auth/server/auth-action-origin";
import type { AccountAccessResult } from "../admin-user-types";
import { restoreAccount, suspendAccount } from "./account-access";
import { listUsers } from "./admin-user-directory";

export async function submitDirectorySearch(
  _previous: unknown,
  data: FormData,
) {
  if (!(await hasActionOrigin())) return { status: "forbidden" } as const;
  if (
    !(data instanceof FormData) ||
    ["search", "role", "enabled", "cursor"].some(
      (field) => data.getAll(field).length > 1,
    )
  )
    return { status: "invalid-filters" } as const;
  const filters = {
    search: data.get("search"),
    role: data.get("role"),
    enabled: data.get("enabled"),
  };
  const cursor = data.get("cursor") || undefined;
  const result = await listUsers(filters, cursor);
  if (result.status !== "authorized") return result;
  return {
    ...result,
    cursor: typeof cursor === "string" ? cursor : undefined,
  };
}

function refreshAccount(result: AccountAccessResult) {
  if (
    result.status === "success" ||
    result.status === "no-op" ||
    result.status === "stale" ||
    result.status === "unconfirmed"
  )
    refresh();
  return result;
}

export async function submitAccountSuspension(input: unknown) {
  return refreshAccount(await suspendAccount(input));
}

export async function submitAccountRestoration(input: unknown) {
  return refreshAccount(await restoreAccount(input));
}
