import { Eye, Lock } from "lucide-react";
import Link from "next/link";
import { redirect } from "next/navigation";
import { ProtectedAccessMessage } from "@/features/authorization/components/protected-access-message";
import { AuthorizationError } from "@/features/authorization/server/authorization";
import { getProviderRecordAccess } from "@/features/authorization/server/patient-record-access";
import { AssignedPatientDirectory } from "@/features/care-assignments/components/assigned-patient-directory";
import { listMyAssignedPatients } from "@/features/care-assignments/server/assigned-patient-service";
import { reportServerError } from "@/server/report-server-error";
import { BrowserTime } from "@/shared/components/browser-time";
import { EmptyState, ErrorState } from "@/shared/components/feedback-states";
import { cn } from "@/shared/lib/utils";
import {
  doctorMedicalNotesPath,
  doctorPatientMedicalNotesPath,
  patientMedicalFeedbackPath,
} from "../medical-note-paths";
import {
  manageMedicalNotes,
  readDoctorMedicalNotes,
  readPatientMedicalFeedback,
} from "../server/medical-note-repository";
import { MedicalNoteForm } from "./medical-note-form";

type Search = Promise<{ page?: string | string[] }>;

function pageNumber(page?: string | string[]) {
  return typeof page === "string" && /^[1-9]\d{0,5}$/.test(page)
    ? Number(page)
    : 1;
}

const loadFailure = { status: "unavailable" } as const;

function reportMedicalNotesLoadFailure(error: unknown) {
  reportServerError("Load medical notes failed", error);
  return loadFailure;
}
const linkStyle = "text-sm font-medium underline underline-offset-4";

function HistoryUnavailable() {
  return (
    <ErrorState
      title="History temporarily unavailable"
      description="Reload this page to try again."
    />
  );
}

type HistoryRow = Extract<
  Awaited<ReturnType<typeof readPatientMedicalFeedback>>,
  { status: "ready" }
>["rows"][number];

function NoteHistory({
  rows,
  path,
  page,
  hasNext,
}: {
  rows: (HistoryRow & { visibleToPatient?: boolean })[];
  path: string;
  page: number;
  hasNext: boolean;
}) {
  const pagePath = (number: number) =>
    number === 1 ? path : `${path}?page=${number}`;
  return (
    <section className="space-y-3">
      <h2 className="text-dms-card-heading">History</h2>
      {rows.length === 0 && (
        <EmptyState
          title="No entries on this page"
          description="Saved entries for this view will appear here."
        />
      )}
      {rows.map((row) => (
        <article
          key={row.id}
          className="min-w-0 space-y-3 rounded-2xl border bg-card p-5 shadow-card sm:p-6"
        >
          <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2">
            <div className="min-w-0 space-y-1">
              <h3 className="wrap-anywhere text-dms-card-heading">
                {row.title}
              </h3>
              <p className="wrap-anywhere text-muted-foreground text-sm">
                {row.author} ·{" "}
                <BrowserTime instant={row.createdAt.toISOString()} />
              </p>
            </div>
            {typeof row.visibleToPatient === "boolean" && (
              <p
                className={cn(
                  "inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 font-medium text-dms-caption",
                  row.visibleToPatient
                    ? "bg-information-soft text-information-foreground"
                    : "bg-neutral-soft text-neutral-foreground",
                )}
              >
                {row.visibleToPatient ? (
                  <Eye aria-hidden="true" className="size-3.5" />
                ) : (
                  <Lock aria-hidden="true" className="size-3.5" />
                )}
                {row.visibleToPatient
                  ? "Shared with patient"
                  : "Private clinical note"}
              </p>
            )}
          </div>
          <p className="wrap-anywhere whitespace-pre-wrap border-t pt-3 text-dms-body">
            {row.content}
          </p>
        </article>
      ))}
      {(page > 1 || hasNext) && (
        <nav
          aria-label="History pages"
          className="flex flex-wrap items-center gap-4"
        >
          {page > 1 && (
            <Link
              className={linkStyle}
              href={pagePath(page - 1)}
              prefetch={false}
            >
              Previous
            </Link>
          )}
          <span className="text-sm">Page {page}</span>
          {hasNext && page < 999999 && (
            <Link
              className={linkStyle}
              href={pagePath(page + 1)}
              prefetch={false}
            >
              Next
            </Link>
          )}
        </nav>
      )}
    </section>
  );
}

export async function DoctorMedicalNotesDirectory() {
  const access = await getProviderRecordAccess(manageMedicalNotes, "DOCTOR");
  if (access.status === "unauthenticated") redirect("/login");
  if (access.status !== "allowed")
    return <ProtectedAccessMessage access={access} />;
  const result = await listMyAssignedPatients("DOCTOR", { search: "" });
  if (result.status === "unauthenticated") redirect("/login");
  return (
    <AssignedPatientDirectory
      initial={result}
      role={access.role}
      links={{ basePath: doctorMedicalNotesPath, label: "Open medical notes" }}
    />
  );
}

export async function DoctorPatientMedicalNotes({
  params,
  searchParams,
}: {
  params: Promise<{ patientId: string }>;
  searchParams: Search;
}) {
  const { patientId } = await params;
  const page = pageNumber((await searchParams).page);
  const result = await readDoctorMedicalNotes(patientId, page).catch(
    (error: unknown) =>
      error instanceof AuthorizationError
        ? ({ status: error.code } as const)
        : reportMedicalNotesLoadFailure(error),
  );
  if (result.status === "unauthenticated") redirect("/login");
  if (result.status === "renewable")
    return <ProtectedAccessMessage access={{ status: result.status }} />;
  const back = (
    <Link className={linkStyle} href={doctorMedicalNotesPath} prefetch={false}>
      Choose another patient
    </Link>
  );
  if (result.status === "forbidden") {
    return (
      <EmptyState
        kind="access"
        title="Patient notes unavailable"
        description="Open a patient from your active medical assignments."
        primaryAction={back}
      />
    );
  }
  if (result.status !== "ready") return <HistoryUnavailable />;
  const path = doctorPatientMedicalNotesPath(patientId);
  return (
    <div className="space-y-6">
      {back}
      {page === 1 ? (
        <section className="rounded-2xl border bg-card p-5 shadow-card sm:p-6">
          <MedicalNoteForm
            key={patientId}
            patientId={patientId}
            patientName={result.patient.name}
          />
        </section>
      ) : (
        <h2 className="wrap-anywhere text-dms-card-heading">
          {result.patient.name}
        </h2>
      )}
      <NoteHistory {...result} path={path} page={page} />
    </div>
  );
}

export async function PatientMedicalFeedback({
  searchParams,
}: {
  searchParams: Search;
}) {
  const page = pageNumber((await searchParams).page);
  const result = await readPatientMedicalFeedback(page).catch(
    reportMedicalNotesLoadFailure,
  );
  if (result.status === "unauthenticated") redirect("/login");
  if (result.status === "unavailable") return <HistoryUnavailable />;
  if (result.status !== "ready")
    return <ProtectedAccessMessage access={result} />;
  return (
    <NoteHistory {...result} path={patientMedicalFeedbackPath} page={page} />
  );
}
