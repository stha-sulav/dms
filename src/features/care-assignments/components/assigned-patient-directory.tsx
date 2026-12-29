"use client";

import { Search } from "lucide-react";
import Link from "next/link";
import { type FormEvent, useRef, useState, useTransition } from "react";
import { ProtectedAccessMessage } from "@/features/authorization/components/protected-access-message";
import { DataTable } from "@/shared/components/data-table";
import { EmptyState, ErrorState } from "@/shared/components/feedback-states";
import { FormField } from "@/shared/components/form-layout";
import { InitialsAvatar } from "@/shared/components/initials-avatar";
import { TableLoading } from "@/shared/components/loading-state";
import { Button } from "@/shared/components/ui/button";
import { Input } from "@/shared/components/ui/input";
import {
  Pagination,
  PaginationContent,
  PaginationItem,
} from "@/shared/components/ui/pagination";
import {
  type AssignedPatient,
  type AssignedPatientPage,
  assignedPatientPaths,
} from "../assigned-patient-types";
import type { ProfessionalRole } from "../assignment-types";
import {
  searchDoctorPatients,
  searchNutritionistPatients,
} from "../server/assigned-patient-actions";
import { AssignmentDate, scopeLabel } from "./assignment-display";

const searches = {
  DOCTOR: searchDoctorPatients,
  NUTRITIONIST: searchNutritionistPatients,
};

type PatientLinks = { basePath: string; label: string };

const SCOPE_BADGE =
  "inline-flex items-center rounded-full bg-primary-soft px-2.5 py-0.5 font-medium text-dms-caption text-primary-soft-foreground";

function OverviewLink({
  patient,
  role,
  links,
}: {
  patient: AssignedPatient;
  role: ProfessionalRole;
  links?: PatientLinks;
}) {
  const { basePath, label } = links ?? {
    basePath: assignedPatientPaths[role],
    label: "View overview",
  };
  return (
    <Link
      href={`${basePath}/${patient.patientProfileId}`}
      prefetch={false}
      aria-label={
        links
          ? `${label} for ${patient.name}`
          : `Patient overview for ${patient.name}`
      }
      className="inline-flex min-h-11 items-center rounded-lg font-medium text-primary underline-offset-4 hover:underline"
    >
      {label}
    </Link>
  );
}

export function AssignedPatientResults({
  rows,
  role,
  hasNext,
  links,
}: {
  rows: AssignedPatient[];
  role: ProfessionalRole;
  hasNext: boolean;
  links?: PatientLinks;
}) {
  if (!rows.length)
    return (
      <EmptyState
        title="No eligible patients on this page"
        description={
          hasNext
            ? "Continue to the next page to check more assignments."
            : "Try a different search or check with your administrator about active care assignments."
        }
      />
    );
  return (
    <>
      <div className="hidden min-w-0 md:block">
        <DataTable
          caption="My assigned patients"
          rowKey={(patient) => patient.patientProfileId}
          state={{ status: "ready", rows, empty: null }}
          columns={[
            {
              id: "name",
              heading: "Patient",
              cell: (patient) => (
                <span className="flex items-center gap-3">
                  <InitialsAvatar className="size-9" name={patient.name} />
                  <span className="block min-w-32 max-w-52 whitespace-normal font-medium wrap-anywhere">
                    {patient.name}
                  </span>
                </span>
              ),
            },
            {
              id: "scope",
              heading: "Approved care scope",
              cell: (patient) => (
                <span className={SCOPE_BADGE}>
                  {scopeLabel(patient.careScope)}
                </span>
              ),
            },
            {
              id: "date",
              heading: "Assigned",
              sort: "descending",
              cell: (patient) => <AssignmentDate value={patient.assignedAt} />,
            },
            {
              id: "overview",
              heading: links?.label ?? "Patient overview",
              cell: (patient) => (
                <OverviewLink patient={patient} role={role} links={links} />
              ),
            },
          ]}
        />
      </div>
      <ul
        className="grid min-w-0 gap-3 sm:grid-cols-2 md:hidden"
        aria-label="My assigned patients"
      >
        {rows.map((patient) => (
          <li
            key={patient.patientProfileId}
            className="min-w-0 space-y-3 rounded-2xl border bg-card p-4 text-card-foreground shadow-card"
          >
            <div className="flex items-center gap-3">
              <InitialsAvatar name={patient.name} />
              <h2 className="text-dms-card-heading wrap-anywhere">
                {patient.name}
              </h2>
            </div>
            <dl className="grid gap-3 border-t pt-3 text-sm">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <dt className="text-muted-foreground">Approved care scope</dt>
                <dd>
                  <span className={SCOPE_BADGE}>
                    {scopeLabel(patient.careScope)}
                  </span>
                </dd>
              </div>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <dt className="text-muted-foreground">Assigned</dt>
                <dd>
                  <AssignmentDate value={patient.assignedAt} />
                </dd>
              </div>
            </dl>
            <OverviewLink patient={patient} role={role} links={links} />
          </li>
        ))}
      </ul>
    </>
  );
}

export function AssignedPatientDirectory({
  initial,
  role,
  links,
}: {
  initial: AssignedPatientPage;
  role: ProfessionalRole;
  links?: PatientLinks;
}) {
  const [page, setPage] = useState(initial);
  const [request, setRequest] = useState({ search: "", trail: [] as string[] });
  const [pending, startTransition] = useTransition();
  const running = useRef(false);

  function load(search: string, trail: string[]) {
    if (running.current) return;
    running.current = true;
    setRequest({ search, trail });
    startTransition(async () => {
      try {
        setPage(await searches[role]({ search }, trail.at(-1)));
      } catch {
        setPage({ status: "unavailable" });
      } finally {
        running.current = false;
      }
    });
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const value = new FormData(event.currentTarget).get("search");
    load(typeof value === "string" ? value : "", []);
  }

  return (
    <div className="min-w-0 space-y-4">
      <form
        className="flex flex-wrap items-end gap-3 rounded-2xl border bg-card p-4 shadow-card sm:p-5"
        onSubmit={submit}
      >
        <div className="w-full min-w-0 sm:w-96">
          <FormField label="Patient name">
            {({ labelId: _, ...field }) => (
              <div className="relative">
                <Search
                  aria-hidden="true"
                  className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground"
                />
                <Input
                  {...field}
                  className="ps-9"
                  maxLength={150}
                  name="search"
                  placeholder="Search by name"
                  type="search"
                />
              </div>
            )}
          </FormField>
        </div>
        <Button type="submit" size="action" disabled={pending}>
          Search patients
        </Button>
      </form>
      {pending ? (
        <TableLoading />
      ) : page.status === "ready" ? (
        <>
          <AssignedPatientResults
            rows={page.rows}
            role={role}
            hasNext={page.next !== null}
            links={links}
          />
          {(request.trail.length > 0 || page.next) && (
            <Pagination aria-label="Assigned patient pages">
              <PaginationContent>
                <PaginationItem>
                  <Button
                    type="button"
                    size="action"
                    variant="outline"
                    disabled={!request.trail.length}
                    onClick={() =>
                      load(request.search, request.trail.slice(0, -1))
                    }
                  >
                    Previous
                  </Button>
                </PaginationItem>
                <PaginationItem>
                  <Button
                    type="button"
                    size="action"
                    variant="outline"
                    disabled={!page.next}
                    onClick={() => {
                      if (page.next)
                        load(request.search, [...request.trail, page.next]);
                    }}
                  >
                    Next
                  </Button>
                </PaginationItem>
              </PaginationContent>
            </Pagination>
          )}
        </>
      ) : page.status === "forbidden" || page.status === "renewable" ? (
        <ProtectedAccessMessage access={{ status: page.status }} />
      ) : (
        <ErrorState
          title="Assigned patients unavailable"
          description={
            page.status === "unauthenticated"
              ? "Sign in again to continue."
              : page.status === "invalid-cursor"
                ? "This page link is invalid or has expired. Start a new search."
                : page.status === "invalid-input"
                  ? "Enter a patient name of up to 150 characters."
                  : "Patient eligibility or assignment data could not be verified. Try again."
          }
          retry={
            page.status === "unavailable"
              ? () => load(request.search, request.trail)
              : undefined
          }
        />
      )}
    </div>
  );
}
