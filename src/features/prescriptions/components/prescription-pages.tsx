import Link from "next/link";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { ProtectedAccessMessage } from "@/features/authorization/components/protected-access-message";
import { AuthorizationError } from "@/features/authorization/server/authorization";
import { getProviderRecordAccess } from "@/features/authorization/server/patient-record-access";
import { AssignedPatientDirectory } from "@/features/care-assignments/components/assigned-patient-directory";
import { listMyAssignedPatients } from "@/features/care-assignments/server/assigned-patient-service";
import { AdherenceForm } from "@/features/medications/components/adherence-form";
import { AdherenceHistory } from "@/features/medications/components/adherence-history";
import { reportServerError } from "@/server/report-server-error";
import { EmptyState, ErrorState } from "@/shared/components/feedback-states";
import { FormLoading } from "@/shared/components/loading-state";
import { Button } from "@/shared/components/ui/button";
import {
  doctorPatientPrescriptionsPath,
  doctorPrescriptionsPath,
  patientPrescriptionsPath,
} from "../prescription-paths";
import {
  readDoctorPrescriptions,
  readPatientPrescriptions,
} from "../server/prescription-repository";
import { PrescriptionSummary } from "./prescription-details";
import { PrescriptionForm } from "./prescription-form";

type Search = Promise<{
  page?: string | string[];
  adherencePage?: string | string[];
  today?: string | string[];
}>;

function pageNumber(page?: string | string[]) {
  return typeof page === "string" && /^[1-9]\d{0,5}$/.test(page)
    ? Number(page)
    : 1;
}

function HistoryPages({
  path,
  page,
  hasNext,
}: {
  path: string;
  page: number;
  hasNext: boolean;
}) {
  const link = (number: number) =>
    number === 1 ? path : `${path}?page=${number}`;
  if (page === 1 && !hasNext) return null;
  return (
    <nav
      aria-label="Prescription pages"
      className="flex flex-wrap items-center gap-3"
    >
      {page > 1 && (
        <Button
          render={<Link href={link(page - 1)} prefetch={false} />}
          nativeButton={false}
          variant="outline"
        >
          Previous
        </Button>
      )}
      <span className="text-sm">Page {page}</span>
      {hasNext && page < 999999 && (
        <Button
          render={<Link href={link(page + 1)} prefetch={false} />}
          nativeButton={false}
          variant="outline"
        >
          Next
        </Button>
      )}
    </nav>
  );
}

function LoadFailed() {
  return (
    <ErrorState
      title="Prescriptions temporarily unavailable"
      description="Reload this page to try again."
    />
  );
}

export async function DoctorPrescriptionDirectory() {
  const role = "DOCTOR";
  const access = await getProviderRecordAccess(
    "prescriptions:manage-assigned",
    role,
  );
  if (access.status === "unauthenticated") redirect("/login");
  if (access.status !== "allowed")
    return <ProtectedAccessMessage access={access} />;
  const result = await listMyAssignedPatients(role, { search: "" });
  if (result.status === "unauthenticated") redirect("/login");
  return (
    <AssignedPatientDirectory
      initial={result}
      role={role}
      links={{ basePath: doctorPrescriptionsPath, label: "View prescriptions" }}
    />
  );
}

export async function DoctorPatientPrescriptions({
  params,
  searchParams,
}: {
  params: Promise<{ patientId: string }>;
  searchParams: Search;
}) {
  const { patientId } = await params;
  const page = pageNumber((await searchParams).page);
  const result = await readDoctorPrescriptions(patientId, page).catch(
    (error: unknown) =>
      ({
        status:
          error instanceof AuthorizationError ? error.code : "unavailable",
      }) as const,
  );
  if (result.status === "unauthenticated") redirect("/login");
  const back = (
    <Button
      render={<Link href={doctorPrescriptionsPath} prefetch={false} />}
      nativeButton={false}
      variant="outline"
    >
      Choose another patient
    </Button>
  );
  if (result.status === "forbidden")
    return (
      <EmptyState
        kind="access"
        title="Patient prescriptions unavailable"
        description="Choose a patient from your active care assignments."
        primaryAction={back}
      />
    );
  if (result.status === "renewable")
    return <ProtectedAccessMessage access={{ status: result.status }} />;
  if (result.status !== "ready") return <LoadFailed />;
  return (
    <div className="space-y-6">
      {back}
      <section className="space-y-5 rounded-2xl border bg-card p-5 shadow-card sm:p-6">
        <h2 className="wrap-anywhere text-dms-h3">
          New prescription for {result.patient.name}
        </h2>
        <PrescriptionForm patientId={patientId} />
      </section>
      <section className="space-y-4">
        <h2 className="text-dms-h3">Prescriptions you issued</h2>
        {!result.rows.length && (
          <EmptyState
            title="No prescriptions on this page"
            description="Saved prescriptions will appear in this list."
          />
        )}
        {result.rows.map((prescription) => (
          <article
            key={prescription.id}
            className="space-y-4 rounded-2xl border bg-card p-5 shadow-card sm:p-6"
          >
            <PrescriptionSummary prescription={prescription} />
            {prescription.status === "ACTIVE" && (
              <details className="space-y-4 border-t pt-3">
                <summary className="flex min-h-11 cursor-pointer items-center rounded-lg font-medium text-primary text-sm hover:underline">
                  Edit prescription
                  <span className="sr-only">
                    {" "}
                    for {prescription.medicationName}, starting{" "}
                    {prescription.startDate}
                  </span>
                </summary>
                <PrescriptionForm
                  patientId={patientId}
                  prescription={prescription}
                />
              </details>
            )}
          </article>
        ))}
        <HistoryPages
          path={doctorPatientPrescriptionsPath(patientId)}
          page={page}
          hasNext={result.hasNext}
        />
      </section>
    </div>
  );
}

const patientSections = [
  { period: 0, label: "Current prescriptions" },
  { period: 1, label: "Upcoming prescriptions" },
  { period: 2, label: "Prescription history" },
];

export async function PatientPrescriptions({
  searchParams,
}: {
  searchParams: Search;
}) {
  const search = await searchParams;
  const page = pageNumber(search.page);
  const adherencePage = pageNumber(search.adherencePage);
  const historyHref = (historyPage: number, timezone?: string) => {
    const query = new URLSearchParams();
    if (page > 1) query.set("page", String(page));
    if (historyPage > 1) query.set("adherencePage", String(historyPage));
    if (timezone) query.set("today", timezone);
    return `${patientPrescriptionsPath}${query.size ? `?${query}` : ""}#adherence-history`;
  };
  const result = await readPatientPrescriptions(page).catch((error) => {
    reportServerError("Load assigned prescriptions failed", error);
    return { status: "unavailable" } as const;
  });
  if (result.status === "unauthenticated") redirect("/login");
  if (result.status === "unavailable") return <LoadFailed />;
  if (result.status !== "ready")
    return <ProtectedAccessMessage access={result} />;
  return (
    <div className="space-y-6">
      <Button
        render={<Link href={historyHref(1)} prefetch={false} />}
        nativeButton={false}
        variant="outline"
      >
        View adherence history
      </Button>
      {!result.rows.length && (
        <EmptyState
          title={
            page === 1
              ? "No prescriptions yet"
              : "No prescriptions on this page"
          }
          description="Prescriptions issued for you will appear here."
        />
      )}
      {patientSections.map(({ period, label }) => {
        const rows = result.rows.filter((row) => row.period === period);
        if (!rows.length) return null;
        return (
          <section key={period} className="space-y-3">
            <h2 className="text-dms-card-heading">{label}</h2>
            {rows.map((prescription) => (
              <article
                key={prescription.id}
                className="space-y-4 rounded-2xl border bg-card p-5 shadow-card sm:p-6"
              >
                <PrescriptionSummary
                  prescription={prescription}
                  prescriber={prescription.prescriber}
                />
                {period === 0 && (
                  <AdherenceForm
                    prescriptionId={prescription.id}
                    medicationName={prescription.medicationName}
                    historyHref={historyHref(1)}
                  />
                )}
              </article>
            ))}
          </section>
        );
      })}
      <HistoryPages
        path={patientPrescriptionsPath}
        page={page}
        hasNext={result.hasNext}
      />
      <Suspense fallback={<FormLoading label="Loading adherence history…" />}>
        <AdherenceHistory
          page={adherencePage}
          href={historyHref}
          prescriptionPage={page}
          path={patientPrescriptionsPath}
          today={search.today}
        />
      </Suspense>
    </div>
  );
}
