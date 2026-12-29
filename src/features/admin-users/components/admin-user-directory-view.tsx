"use client";

import Link from "next/link";
import { redirect } from "next/navigation";
import { useActionState, useState } from "react";
import { ProtectedAccessMessage } from "@/features/authorization/components/protected-access-message";
import { BrowserTime } from "@/shared/components/browser-time";
import { DataTable } from "@/shared/components/data-table";
import { EmptyState, ErrorState } from "@/shared/components/feedback-states";
import { FormField, FormSection } from "@/shared/components/form-layout";
import { TableLoading } from "@/shared/components/loading-state";
import { ProfileAvatar } from "@/shared/components/profile-avatar";
import { Button } from "@/shared/components/ui/button";
import { Input } from "@/shared/components/ui/input";
import {
  Pagination,
  PaginationContent,
  PaginationItem,
} from "@/shared/components/ui/pagination";
import {
  DIRECTORY_BATCH_SIZE,
  type DirectoryAccount,
  type DirectoryResult,
  initialFilters,
} from "../admin-user-types";
import { submitDirectorySearch } from "../server/admin-user-actions";
import {
  confirmationLabels,
  enablementLabels,
  profileLabels,
  roleLabels,
} from "./account-labels";

type ViewState = Awaited<ReturnType<typeof submitDirectorySearch>>;

const formId = "user-directory-filters";
const selectStyle =
  "h-11 w-full rounded-lg border border-input bg-card px-3 text-sm focus-visible:ring-3 focus-visible:ring-ring/50";
const columns = [
  {
    id: "account",
    heading: "Account",
    cell: (row: DirectoryAccount) => (
      <div className="flex min-w-56 max-w-80 items-center gap-3">
        <ProfileAvatar url={row.photoUrl} className="size-10 shrink-0" />
        <div className="min-w-0">
          <p className="truncate font-medium">
            {row.name ?? "Name unavailable"}
          </p>
          <p
            className="truncate text-dms-secondary text-muted-foreground"
            title={row.email ?? undefined}
          >
            {row.email ?? "Email unavailable"}
          </p>
          {row.profile !== "present" && (
            <p className="text-dms-secondary text-muted-foreground">
              {profileLabels[row.profile]}
            </p>
          )}
        </div>
      </div>
    ),
  },
  {
    id: "role",
    heading: "Role",
    cell: (row: DirectoryAccount) => roleLabels[row.role],
  },
  {
    id: "enabled",
    heading: "Account access",
    cell: (row: DirectoryAccount) => enablementLabels[row.enabled],
  },
  {
    id: "confirmation",
    heading: "Cognito status",
    cell: (row: DirectoryAccount) => (
      <div className="space-y-1">
        <p>{confirmationLabels[row.confirmation]}</p>
        {row.provisioning && (
          <Link
            className="block whitespace-normal text-dms-secondary underline"
            href={`/admin/users/provisioning/${row.provisioning.id}`}
            prefetch={false}
          >
            {row.provisioning.label}
          </Link>
        )}
      </div>
    ),
  },
  {
    id: "created",
    heading: "Created",
    cell: (row: DirectoryAccount) =>
      row.createdAt ? <BrowserTime instant={row.createdAt} /> : "Unavailable",
  },
  {
    id: "detail",
    heading: "Details",
    cell: (row: DirectoryAccount) =>
      row.reference ? (
        <Link
          aria-label={
            row.name || row.email
              ? `View details for ${row.name ?? row.email}`
              : undefined
          }
          className="rounded-sm font-medium text-primary underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-ring"
          href={`/admin/users/${row.reference}`}
          prefetch={false}
        >
          View details
        </Link>
      ) : (
        "Identity unavailable"
      ),
  },
];

export function AdminUserDirectoryView({
  initial,
}: {
  initial: DirectoryResult;
}) {
  const [state, action, pending] = useActionState<ViewState, FormData>(
    submitDirectorySearch,
    {
      status: "authorized",
      result: initial,
      filters: initialFilters,
      cursor: undefined,
    },
  );
  const [filters, setFilters] = useState<{
    search: string;
    role: string;
    enabled: string;
  }>({
    search: initialFilters.search,
    role: initialFilters.role,
    enabled: initialFilters.enabled,
  });

  if (state.status === "unauthenticated") redirect("/login");
  if (state.status !== "authorized" && state.status !== "invalid-filters") {
    return <ProtectedAccessMessage access={state} />;
  }

  const applied =
    state.status === "authorized" ? state.filters : initialFilters;
  const sameFilters =
    filters.search.trim().toLowerCase() ===
      applied.search.trim().toLowerCase() &&
    filters.role === applied.role &&
    filters.enabled === applied.enabled;
  const result = state.status === "authorized" ? state.result : state;
  const cursor = state.status === "authorized" ? state.cursor : undefined;

  return (
    <div className="min-w-0 space-y-4">
      <form action={action} id={formId}>
        <FormSection title="Filter accounts">
          <div className="grid items-end gap-4 sm:grid-cols-2 lg:grid-cols-[2fr_1fr_1fr_auto]">
            <FormField label="Search by email or display name">
              {({ labelId: _labelId, ...field }) => (
                <Input
                  {...field}
                  name="search"
                  type="search"
                  autoComplete="off"
                  maxLength={255}
                  value={filters.search}
                  onChange={({ target }) =>
                    setFilters({ ...filters, search: target.value })
                  }
                />
              )}
            </FormField>
            <FormField label="Role">
              {({ labelId: _labelId, ...field }) => (
                <select
                  {...field}
                  className={selectStyle}
                  name="role"
                  value={filters.role}
                  onChange={({ target }) =>
                    setFilters({ ...filters, role: target.value })
                  }
                >
                  <option value="all">All roles</option>
                  <option value="PATIENT">Patient</option>
                  <option value="DOCTOR">Doctor</option>
                  <option value="NUTRITIONIST">Nutritionist</option>
                  <option value="ADMIN">Administrator</option>
                  <option value="issues">Authorization issues</option>
                </select>
              )}
            </FormField>
            <FormField label="Account status">
              {({ labelId: _labelId, ...field }) => (
                <select
                  {...field}
                  className={selectStyle}
                  name="enabled"
                  value={filters.enabled}
                  onChange={({ target }) =>
                    setFilters({ ...filters, enabled: target.value })
                  }
                >
                  <option value="all">All accounts</option>
                  <option value="enabled">Enabled</option>
                  <option value="suspended">Suspended</option>
                </select>
              )}
            </FormField>
            <Button disabled={pending} size="action" type="submit">
              {sameFilters && result.status === "ready"
                ? "Refresh results"
                : "Search"}
            </Button>
          </div>
        </FormSection>
      </form>
      {pending ? (
        <TableLoading />
      ) : result.status === "ready" ? (
        <DataTable
          caption="Application accounts"
          columns={columns}
          rowKey={(row) => row.reference ?? row.index}
          state={{
            status: "ready",
            rows: result.rows.map((row, index) => ({ ...row, index })),
            empty: result.next ? (
              <p className="p-3">
                This batch has no matches. Continue searching to check more
                accounts.
              </p>
            ) : (
              <EmptyState
                kind="search"
                title="No matching accounts"
                description={
                  cursor
                    ? "The remaining batches contained no matches."
                    : "Try a different search or change the filters."
                }
              />
            ),
          }}
          pagination={
            <div className="flex flex-wrap items-center justify-between gap-3">
              <output className="text-dms-secondary text-muted-foreground">
                {result.rows.length}{" "}
                {result.rows.length === 1 ? "account" : "accounts"} shown
              </output>
              {result.next && (
                <Pagination
                  aria-label="Account results"
                  className="mx-0 w-auto"
                >
                  <PaginationContent>
                    <PaginationItem>
                      <Button
                        disabled={!sameFilters}
                        form={formId}
                        name="cursor"
                        value={result.next}
                        type="submit"
                        variant="outline"
                      >
                        {result.rows.length < DIRECTORY_BATCH_SIZE
                          ? "Continue searching"
                          : "Next page"}
                      </Button>
                    </PaginationItem>
                  </PaginationContent>
                </Pagination>
              )}
            </div>
          }
        />
      ) : (
        <ErrorState
          title={
            result.status === "invalid-cursor"
              ? "Search expired or invalid"
              : result.status === "invalid-filters"
                ? "Check the search filters"
                : "Directory information unavailable"
          }
          description={
            result.status === "invalid-cursor"
              ? "Run the search again to start from the first batch."
              : result.status === "invalid-filters"
                ? "Use a supported role, account status, and search value."
                : result.reason === "profiles"
                  ? "Profile information unavailable. Try again to include application display names."
                  : result.reason === "roles"
                    ? "Some roles could not be checked. Try again to apply the role filter."
                    : `Account information could not be loaded. Try again.${result.incident ? ` Reference ${result.incident}.` : ""}`
          }
          navigation={
            result.status === "unavailable" &&
            sameFilters && (
              <Button
                form={formId}
                name="cursor"
                value={cursor ?? ""}
                size="action"
                type="submit"
              >
                Try again
              </Button>
            )
          }
        />
      )}
    </div>
  );
}
