import Link from "next/link";
import { redirect } from "next/navigation";
import { ProtectedAccessMessage } from "@/features/authorization/components/protected-access-message";
import { AuthorizationError } from "@/features/authorization/server/authorization";
import { getProviderRecordAccess } from "@/features/authorization/server/patient-record-access";
import { AssignedPatientDirectory } from "@/features/care-assignments/components/assigned-patient-directory";
import { listMyAssignedPatients } from "@/features/care-assignments/server/assigned-patient-service";
import { reportServerError } from "@/server/report-server-error";
import { EmptyState, ErrorState } from "@/shared/components/feedback-states";
import { Button } from "@/shared/components/ui/button";
import {
  assignedPatientDietPlansPath,
  nutritionistDietPlansPath,
  patientDietPlansPath,
} from "../diet-plan-paths";
import {
  readAssignedPatientDietPlans,
  readPatientDietPlans,
} from "../server/diet-plan-repository";
import { DietPlanSummary } from "./diet-plan-details";
import { DietPlanForm } from "./diet-plan-form";

type Search = Promise<{ page?: string | string[] }>;

async function pageNumber(searchParams: Search) {
  const { page } = await searchParams;
  return typeof page === "string" && /^[1-9]\d{0,5}$/.test(page)
    ? Number(page)
    : 1;
}

function PlanPages({
  page,
  path,
  hasNext,
}: {
  page: number;
  path: string;
  hasNext: boolean;
}) {
  if (page === 1 && !hasNext) return null;
  return (
    <nav
      className="flex flex-wrap items-center gap-3"
      aria-label="Diet plan pages"
    >
      {page > 1 && (
        <Button
          nativeButton={false}
          variant="outline"
          render={
            <Link
              href={page === 2 ? path : `${path}?page=${page - 1}`}
              prefetch={false}
            />
          }
        >
          Previous
        </Button>
      )}
      <span className="text-sm">Page {page}</span>
      {hasNext && page < 999999 && (
        <Button
          nativeButton={false}
          variant="outline"
          render={<Link href={`${path}?page=${page + 1}`} prefetch={false} />}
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
      title="Diet plans temporarily unavailable"
      description="Reload this page to try again."
    />
  );
}

export async function NutritionistDietPlanDirectory() {
  const role = "NUTRITIONIST";
  const access = await getProviderRecordAccess(
    "diet-plans:manage-assigned",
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
      links={{ basePath: nutritionistDietPlansPath, label: "View diet plans" }}
    />
  );
}

export async function AssignedPatientDietPlans({
  params,
  searchParams,
}: {
  params: Promise<{ patientId: string }>;
  searchParams: Search;
}) {
  const { patientId } = await params;
  const page = await pageNumber(searchParams);
  const result = await readAssignedPatientDietPlans(patientId, page).catch(
    (error: unknown) =>
      ({
        status:
          error instanceof AuthorizationError ? error.code : "unavailable",
      }) as const,
  );
  if (result.status === "unauthenticated") redirect("/login");
  if (result.status === "renewable")
    return <ProtectedAccessMessage access={{ status: result.status }} />;
  const back = (
    <Button
      nativeButton={false}
      variant="outline"
      render={<Link href={nutritionistDietPlansPath} prefetch={false} />}
    >
      Choose another patient
    </Button>
  );
  if (result.status === "forbidden")
    return (
      <EmptyState
        kind="access"
        title="Patient diet plans unavailable"
        description="Choose a patient from your active nutrition assignments."
        primaryAction={back}
      />
    );
  if (result.status !== "ready") return <LoadFailed />;

  return (
    <div className="space-y-6">
      {back}
      {page === 1 && (
        <section className="space-y-5 rounded-2xl border bg-card p-5 shadow-card sm:p-6">
          <h2 className="wrap-anywhere text-dms-h3">
            New diet plan for {result.patient.name}
          </h2>
          <DietPlanForm patientId={patientId} />
        </section>
      )}
      <section className="space-y-4">
        <h2 className="wrap-anywhere text-dms-h3">
          Plans you wrote for {result.patient.name}
        </h2>
        {!result.rows.length && (
          <EmptyState
            title={
              page === 1 ? "No diet plans yet" : "No diet plans on this page"
            }
            description="Saved plans will appear here."
          />
        )}
        {result.rows.map((plan) => (
          <article
            key={plan.id}
            className="space-y-4 rounded-2xl border bg-card p-5 shadow-card sm:p-6"
          >
            <DietPlanSummary plan={plan} />
            {(plan.status === "DRAFT" || plan.status === "ACTIVE") && (
              <details className="space-y-4 border-t pt-3">
                <summary className="flex min-h-11 cursor-pointer items-center rounded-lg font-medium text-primary text-sm hover:underline">
                  Edit plan<span className="sr-only"> {plan.title}</span>
                </summary>
                <DietPlanForm patientId={patientId} plan={plan} />
              </details>
            )}
          </article>
        ))}
      </section>
      <PlanPages
        page={page}
        hasNext={result.hasNext}
        path={assignedPatientDietPlansPath(patientId)}
      />
    </div>
  );
}

const patientSections = [
  { period: 0, title: "Current diet plans" },
  { period: 1, title: "Upcoming diet plans" },
  { period: 2, title: "Diet plan history" },
] as const;

export async function PatientDietPlans({
  searchParams,
}: {
  searchParams: Search;
}) {
  const page = await pageNumber(searchParams);
  const result = await readPatientDietPlans(page).catch((error) => {
    reportServerError("Load patient diet plans failed", error);
    return { status: "unavailable" } as const;
  });
  if (result.status === "unauthenticated") redirect("/login");
  if (result.status === "unavailable") return <LoadFailed />;
  if (result.status !== "ready")
    return <ProtectedAccessMessage access={result} />;

  return (
    <div className="space-y-6">
      {!result.rows.length && (
        <EmptyState
          title={
            page === 1 ? "No diet plans yet" : "No diet plans on this page"
          }
          description="Plans shared by your nutritionist will appear here."
        />
      )}
      {patientSections.map(({ period, title }) => {
        const plans = result.rows.filter((plan) => plan.period === period);
        if (!plans.length) return null;
        return (
          <section key={period} className="space-y-4">
            <h2 className="text-dms-h3">{title}</h2>
            {plans.map((plan) => (
              <article
                key={plan.id}
                className="rounded-2xl border bg-card p-5 shadow-card sm:p-6"
              >
                <DietPlanSummary plan={plan} />
              </article>
            ))}
          </section>
        );
      })}
      <PlanPages
        page={page}
        hasNext={result.hasNext}
        path={patientDietPlansPath}
      />
    </div>
  );
}
