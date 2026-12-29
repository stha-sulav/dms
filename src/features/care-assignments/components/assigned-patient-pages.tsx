import Link from "next/link";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { ProtectedAccessMessage } from "@/features/authorization/components/protected-access-message";
import { assignedPatientDietPlansPath } from "@/features/diet-plans/diet-plan-paths";
import { doctorPatientMedicalNotesPath } from "@/features/medical-notes/medical-note-paths";
import { doctorPatientPrescriptionsPath } from "@/features/prescriptions/prescription-paths";
import { EmptyState, ErrorState } from "@/shared/components/feedback-states";
import { InitialsAvatar } from "@/shared/components/initials-avatar";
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
  DoctorHealthPanel,
  NutritionReviewPanel,
} from "./assigned-patient-health-panels";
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
      <PageHeader hideTitle title="My Patients" />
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
      className="min-w-0 overflow-hidden rounded-2xl border bg-card text-card-foreground shadow-card"
      aria-label="Care relationship"
    >
      <div className="flex items-center gap-4 border-b bg-muted/40 p-5 sm:p-6">
        <InitialsAvatar className="size-14 text-lg" name={patient.name} />
        <h2 className="min-w-0 text-dms-h3 wrap-anywhere">{patient.name}</h2>
      </div>
      <dl className="grid gap-5 p-5 sm:grid-cols-3 sm:p-6">
        <div className="space-y-1.5">
          <dt className="text-dms-caption text-muted-foreground">
            Relationship
          </dt>
          <dd className="font-medium">
            <RelationshipStatus status="ACTIVE" />
          </dd>
        </div>
        <div className="space-y-1.5">
          <dt className="text-dms-caption text-muted-foreground">
            Approved care scope
          </dt>
          <dd className="font-medium">{scopeLabel(patient.careScope)}</dd>
        </div>
        <div className="space-y-1.5">
          <dt className="text-dms-caption text-muted-foreground">Assigned</dt>
          <dd className="font-medium">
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
        {role === "DOCTOR" && (
          <>
            <Button
              nativeButton={false}
              render={
                <Link
                  href={doctorPatientMedicalNotesPath(id)}
                  prefetch={false}
                />
              }
              size="action"
            >
              Open medical notes
            </Button>
            <Button
              nativeButton={false}
              render={
                <Link
                  href={doctorPatientPrescriptionsPath(id)}
                  prefetch={false}
                />
              }
              size="action"
              variant="outline"
            >
              Open prescriptions
            </Button>
          </>
        )}
        {role === "NUTRITIONIST" && (
          <Button
            nativeButton={false}
            render={
              <Link href={assignedPatientDietPlansPath(id)} prefetch={false} />
            }
            size="action"
          >
            Open diet plans
          </Button>
        )}
        {back}
      </div>
      <Suspense fallback={<TableLoading />}>
        {role === "DOCTOR" ? (
          <DoctorHealthPanel id={id} />
        ) : (
          <NutritionReviewPanel id={id} />
        )}
      </Suspense>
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
      <PageHeader hideTitle title="Patient Overview" />
      <Suspense fallback={<FormLoading label="Loading patient overview…" />}>
        <Overview role={routeRole} params={params} />
      </Suspense>
    </>
  );
}
