"use client";

import Link from "next/link";
import { type FormEvent, useRef, useState, useTransition } from "react";
import { DataTable } from "@/shared/components/data-table";
import { EmptyState, ErrorState } from "@/shared/components/feedback-states";
import { FormField, FormSection } from "@/shared/components/form-layout";
import { TableLoading } from "@/shared/components/loading-state";
import { Button } from "@/shared/components/ui/button";
import { Input } from "@/shared/components/ui/input";
import {
  Pagination,
  PaginationContent,
  PaginationItem,
} from "@/shared/components/ui/pagination";
import {
  type AssignmentFilters,
  type AssignmentPage,
  type AssignmentSummary,
  initialAssignmentFilters,
} from "../admin-assignment-types";
import { searchAssignments } from "../server/assignment-actions";
import {
  AssignmentDate,
  AssignmentLink,
  RelationshipStatus,
  readFailureMessage,
  scopeLabel,
  selectStyle,
} from "./assignment-display";

function DetailLink({ row }: { row: AssignmentSummary }) {
  return (
    <Link
      className="text-primary underline underline-offset-4"
      href={`/admin/assignments/${row.id}`}
      prefetch={false}
      aria-label={`Assignment details for ${row.patientName} and ${row.providerName}`}
    >
      View details
    </Link>
  );
}

function Scope({ row }: { row: AssignmentSummary }) {
  return (
    <div className="space-y-1">
      <p>{scopeLabel(row.careScope)}</p>
      {row.careScope === null && row.status === "ACTIVE" && (
        <p className="text-dms-secondary text-muted-foreground">
          Professional access blocked
        </p>
      )}
    </div>
  );
}

const columns = [
  {
    id: "patient",
    heading: "Patient",
    cell: (row: AssignmentSummary) => (
      <span className="block min-w-32 max-w-48 whitespace-normal wrap-anywhere">
        {row.patientName}
      </span>
    ),
  },
  {
    id: "provider",
    heading: "Professional",
    cell: (row: AssignmentSummary) => (
      <span className="block min-w-32 max-w-48 whitespace-normal wrap-anywhere">
        {row.providerName}
      </span>
    ),
  },
  {
    id: "scope",
    heading: "Approved scope",
    cell: (row: AssignmentSummary) => <Scope row={row} />,
  },
  {
    id: "status",
    heading: "Status",
    cell: (row: AssignmentSummary) => (
      <RelationshipStatus status={row.status} />
    ),
  },
  {
    id: "assigned",
    heading: "Created",
    sort: "descending" as const,
    cell: (row: AssignmentSummary) => <AssignmentDate value={row.assignedAt} />,
  },
  {
    id: "revoked",
    heading: "Revoked",
    cell: (row: AssignmentSummary) => <AssignmentDate value={row.revokedAt} />,
  },
  {
    id: "detail",
    heading: "Assignment",
    cell: (row: AssignmentSummary) => <DetailLink row={row} />,
  },
];

export function AssignmentDirectoryResults({
  rows,
}: {
  rows: AssignmentSummary[];
}) {
  const empty = (
    <EmptyState
      title="No matching assignments"
      description="Try a different name or filter."
    />
  );
  return (
    <>
      <div className="hidden min-w-0 lg:block">
        <DataTable
          caption="Care assignments"
          columns={columns}
          rowKey={(row) => row.id}
          state={{ status: "ready", rows, empty }}
        />
      </div>
      <div className="lg:hidden">
        {rows.length === 0 ? (
          empty
        ) : (
          <ul
            aria-label="Care assignments"
            className="grid min-w-0 gap-3 md:grid-cols-2"
          >
            {rows.map((row) => (
              <li
                key={row.id}
                className="min-w-0 space-y-3 rounded-xl border bg-card p-4 text-card-foreground"
              >
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <h2 className="min-w-0 text-dms-card-heading wrap-anywhere">
                    {row.patientName}
                  </h2>
                  <RelationshipStatus status={row.status} />
                </div>
                <dl className="grid gap-2 text-sm">
                  <div>
                    <dt className="text-muted-foreground">Professional</dt>
                    <dd className="wrap-anywhere">{row.providerName}</dd>
                  </div>
                  <div>
                    <dt className="text-muted-foreground">Approved scope</dt>
                    <dd>
                      <Scope row={row} />
                    </dd>
                  </div>
                  <div>
                    <dt className="text-muted-foreground">Created</dt>
                    <dd>
                      <AssignmentDate value={row.assignedAt} />
                    </dd>
                  </div>
                  {row.revokedAt && (
                    <div>
                      <dt className="text-muted-foreground">Revoked</dt>
                      <dd>
                        <AssignmentDate value={row.revokedAt} />
                      </dd>
                    </div>
                  )}
                </dl>
                <DetailLink row={row} />
              </li>
            ))}
          </ul>
        )}
      </div>
    </>
  );
}

export function AssignmentDirectoryView({
  initial,
}: {
  initial: AssignmentPage<AssignmentSummary>;
}) {
  const [result, setResult] = useState(initial);
  const [filters, setFilters] = useState(initialAssignmentFilters);
  const [trail, setTrail] = useState<string[]>([]);
  const [pending, startTransition] = useTransition();
  const running = useRef(false);

  function load(search: AssignmentFilters, path: string[]) {
    if (running.current) return;
    running.current = true;
    startTransition(async () => {
      try {
        const response = await searchAssignments(search, path.at(-1));
        setResult(response);
        setFilters(search);
        setTrail(path);
      } catch {
        setResult({ status: "unavailable" });
      } finally {
        running.current = false;
      }
    });
  }

  function search(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    load(
      {
        patient: String(data.get("patient") ?? ""),
        provider: String(data.get("provider") ?? ""),
        status: data.get("status") as AssignmentFilters["status"],
        scope: data.get("scope") as AssignmentFilters["scope"],
      },
      [],
    );
  }

  return (
    <div className="min-w-0 space-y-4">
      {result.status === "ready" && (
        <div className="flex justify-end">
          <AssignmentLink href="/admin/assignments/new" primary>
            New assignment
          </AssignmentLink>
        </div>
      )}
      <form onSubmit={search}>
        <FormSection title="Find assignments">
          <div className="grid items-end gap-4 sm:grid-cols-2 xl:grid-cols-[repeat(4,minmax(0,1fr))_auto]">
            <FormField label="Patient name">
              {({ labelId: _, ...field }) => (
                <Input
                  {...field}
                  type="search"
                  name="patient"
                  maxLength={150}
                />
              )}
            </FormField>
            <FormField label="Professional name">
              {({ labelId: _, ...field }) => (
                <Input
                  {...field}
                  type="search"
                  name="provider"
                  maxLength={150}
                />
              )}
            </FormField>
            <FormField label="Status">
              {({ labelId: _, ...field }) => (
                <select {...field} name="status" className={selectStyle}>
                  <option value="ALL">All statuses</option>
                  <option value="PENDING">Pending</option>
                  <option value="ACTIVE">Active</option>
                  <option value="REVOKED">Revoked</option>
                </select>
              )}
            </FormField>
            <FormField label="Approved care scope">
              {({ labelId: _, ...field }) => (
                <select {...field} name="scope" className={selectStyle}>
                  <option value="ALL">All scopes</option>
                  <option value="MEDICAL">Medical</option>
                  <option value="NUTRITION">Nutrition</option>
                  <option value="UNCLASSIFIED">Unclassified</option>
                </select>
              )}
            </FormField>
            <Button type="submit" size="action" disabled={pending}>
              Apply filters
            </Button>
          </div>
        </FormSection>
      </form>
      {pending ? (
        <TableLoading />
      ) : result.status === "ready" ? (
        <>
          <AssignmentDirectoryResults rows={result.rows} />
          {(trail.length > 0 || result.next) && (
            <Pagination aria-label="Care assignment pages">
              <PaginationContent>
                <PaginationItem>
                  <Button
                    type="button"
                    variant="outline"
                    size="action"
                    disabled={trail.length === 0}
                    onClick={() => load(filters, trail.slice(0, -1))}
                  >
                    Previous
                  </Button>
                </PaginationItem>
                <PaginationItem>
                  <Button
                    type="button"
                    variant="outline"
                    size="action"
                    disabled={!result.next}
                    onClick={() => {
                      if (result.next) load(filters, [...trail, result.next]);
                    }}
                  >
                    Next
                  </Button>
                </PaginationItem>
              </PaginationContent>
            </Pagination>
          )}
        </>
      ) : (
        <ErrorState
          title="Assignments unavailable"
          description={readFailureMessage(result)}
        />
      )}
    </div>
  );
}
