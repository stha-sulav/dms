import Link from "next/link";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { ProtectedAccessMessage } from "@/features/authorization/components/protected-access-message";
import { doctorPatientMedicalNotesPath } from "@/features/medical-notes/medical-note-paths";
import { EmptyState, ErrorState } from "@/shared/components/feedback-states";
import { FormLoading, TableLoading } from "@/shared/components/loading-state";
import { PageHeader } from "@/shared/components/page-header";
import { Button } from "@/shared/components/ui/button";
import {
  type AssignedPatientOverview,
  assignedPatientPaths,
} from "../assigned-patient-types";
import type { ProfessionalRole } from "../assignment-types";
import {
  getMyAssignedPatientOverview,
  listMyAssignedPatients,
} from "../server/assigned-patient-service";
import { AssignedPatientDirectory } from "./assigned-patient-directory";
import {
  AssignmentDate,
  RelationshipStatus,
  scopeLabel,
} from "./assignment-display";

async function Directory({ role }: { role: ProfessionalRole }) {
  const result = await listMyAssignedPatients(role, { search: "" });
  if (result.status === "unauthenticated") redirect("/login");
  if (result.status === "forbidden" || result.status === "renewable")
    return <ProtectedAccessMessage access={{ status: result.status }} />;
  return <AssignedPatientDirectory initial={result} role={role} />;
}

export function MyPatientsPage({ routeRole }: { routeRole: ProfessionalRole }) {
  return (
    <>
      <PageHeader
        title="My Patients"
        description="View patients with eligible active care relationships."
      />
      <Suspense fallback={<TableLoading />}>
        <Directory role={routeRole} />
      </Suspense>
    </>
  );
}

export function PatientOverviewSummary({
  patient,
}: {
  patient: AssignedPatientOverview;
}) {
  return (
    <section
      className="min-w-0 space-y-4 rounded-xl border bg-card p-4 text-card-foreground sm:p-6"
      aria-label="Care relationship"
    >
      <h2 className="text-dms-card-heading wrap-anywhere">{patient.name}</h2>
      <dl className="grid gap-4 sm:grid-cols-3">
        <div>
          <dt className="text-dms-label">Relationship</dt>
          <dd>
            <RelationshipStatus status="ACTIVE" />
          </dd>
        </div>
        <div>
          <dt className="text-dms-label">Approved care scope</dt>
          <dd>{scopeLabel(patient.careScope)}</dd>
        </div>
        <div>
          <dt className="text-dms-label">Assigned</dt>
          <dd>
            <AssignmentDate value={patient.assignedAt} />
          </dd>
        </div>
      </dl>
    </section>
  );
}

async function Overview({
  role,
  params,
}: {
  role: ProfessionalRole;
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const result = await getMyAssignedPatientOverview(role, id);
  if (result.status === "unauthenticated") redirect("/login");
  if (result.status === "forbidden" || result.status === "renewable")
    return <ProtectedAccessMessage access={{ status: result.status }} />;
  const back = (
    <Button
      nativeButton={false}
      render={<Link href={assignedPatientPaths[role]} prefetch={false} />}
      size="action"
      variant="outline"
    >
      Return to My Patients
    </Button>
  );
  if (result.status === "not-found")
    return (
      <EmptyState
        title="Patient overview unavailable"
        description="Open a current overview from My Patients."
        primaryAction={back}
      />
    );
  if (result.status !== "ready")
    return (
      <ErrorState
        title="Patient overview temporarily unavailable"
        description="Patient eligibility or the current assignment could not be verified. Reload this page to try again."
        navigation={back}
      />
    );
  return (
    <div className="space-y-5">
      <PatientOverviewSummary patient={result.patient} />
      <div className="flex flex-wrap gap-3">
        {back}
        {role === "DOCTOR" && (
          <Button
            nativeButton={false}
            render={
              <Link href={doctorPatientMedicalNotesPath(id)} prefetch={false} />
            }
            size="action"
          >
            Open medical notes
          </Button>
        )}
      </div>
    </div>
  );
}

export function AssignedPatientOverviewPage({
  routeRole,
  params,
}: {
  routeRole: ProfessionalRole;
  params: Promise<{ id: string }>;
}) {
  return (
    <>
      <PageHeader title="Patient Overview" />
      <Suspense fallback={<FormLoading label="Loading patient overview…" />}>
        <Overview role={routeRole} params={params} />
      </Suspense>
    </>
  );
}
