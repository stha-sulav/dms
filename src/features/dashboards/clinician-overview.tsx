import {
  ArrowUpRight,
  ChevronRight,
  ClipboardList,
  type LucideIcon,
  NotebookPen,
  Pill,
  Users,
  Utensils,
} from "lucide-react";
import Link from "next/link";
import { assignedPatientPaths } from "@/features/care-assignments/assigned-patient-types";
import type { ProfessionalRole } from "@/features/care-assignments/assignment-types";
import {
  assignedPatientDietPlansPath,
  nutritionistDietPlansPath,
} from "@/features/diet-plans/diet-plan-paths";
import { doctorMedicalNotesPath } from "@/features/medical-notes/medical-note-paths";
import {
  doctorPatientPrescriptionsPath,
  doctorPrescriptionsPath,
} from "@/features/prescriptions/prescription-paths";
import { BrowserTime } from "@/shared/components/browser-time";
import {
  DashboardSection,
  StatisticCard,
} from "@/shared/components/dashboard-presentation";
import { EmptyState, ErrorState } from "@/shared/components/feedback-states";
import { InitialsAvatar } from "@/shared/components/initials-avatar";
import { Button } from "@/shared/components/ui/button";
import { cn } from "@/shared/lib/utils";
import type { readClinicianDashboard } from "./server/clinician-dashboard";

type DashboardData = Awaited<ReturnType<typeof readClinicianDashboard>>;

const TONES = [
  "bg-primary-soft text-primary-soft-foreground",
  "bg-tint-sky text-tint-sky-foreground",
  "bg-tint-amber text-tint-amber-foreground",
] as const;

type Shortcut = {
  href: string;
  label: string;
  description: string;
  icon: LucideIcon;
  tone: string;
};

function shortcutsFor(role: ProfessionalRole): Shortcut[] {
  const patients: Shortcut = {
    href: assignedPatientPaths[role],
    label: "My Patients",
    description: "Open patient overviews and records",
    icon: Users,
    tone: TONES[0],
  };
  if (role === "DOCTOR")
    return [
      patients,
      {
        href: doctorPrescriptionsPath,
        label: "Prescriptions",
        description: "Issue or update medications",
        icon: Pill,
        tone: TONES[2],
      },
      {
        href: doctorMedicalNotesPath,
        label: "Medical Notes",
        description: "Review and share visit feedback",
        icon: NotebookPen,
        tone: TONES[1],
      },
    ];
  return [
    patients,
    {
      href: nutritionistDietPlansPath,
      label: "Diet Plans",
      description: "Draft, publish and update plans",
      icon: Utensils,
      tone: TONES[2],
    },
  ];
}

function QuickActions({ role }: { role: ProfessionalRole }) {
  return (
    <section aria-labelledby="quick-actions-heading" className="space-y-4">
      <h2 className="text-dms-h2 tracking-tight" id="quick-actions-heading">
        Quick actions
      </h2>
      <nav aria-label="Patient care shortcuts">
        <ul className="grid gap-4 sm:grid-cols-2">
          {shortcutsFor(role).map(
            ({ href, label, description, icon: Icon, tone }) => (
              <li key={href}>
                <div className="group/shortcut relative flex h-full flex-col gap-4 rounded-xl border bg-card p-5 text-card-foreground shadow-card outline-ring transition duration-150 ease-out hover:-translate-y-0.5 hover:border-primary/40 hover:shadow-raised has-[a:focus-visible]:outline-2">
                  <div className="flex items-start justify-between gap-3">
                    <span
                      className={cn(
                        "grid size-11 shrink-0 place-items-center rounded-full",
                        tone,
                      )}
                    >
                      <Icon aria-hidden="true" className="size-5" />
                    </span>
                    <ArrowUpRight
                      aria-hidden="true"
                      className="size-[18px] shrink-0 text-muted-foreground transition-colors duration-150 group-hover/shortcut:text-primary"
                    />
                  </div>
                  <div className="min-w-0">
                    <Link
                      className="block font-heading font-semibold text-base after:absolute after:inset-0 after:rounded-xl after:content-[''] focus-visible:outline-none"
                      href={href}
                      prefetch={false}
                    >
                      {label}
                    </Link>
                    <p className="mt-0.5 text-[13px] text-muted-foreground leading-5">
                      {description}
                    </p>
                  </div>
                </div>
              </li>
            ),
          )}
        </ul>
      </nav>
    </section>
  );
}

function PatientTable({
  data,
  isDoctor,
  listPath,
}: {
  data: NonNullable<DashboardData>;
  isDoctor: boolean;
  listPath: string;
}) {
  const recordLabel = isDoctor ? "Prescriptions" : "Diet plans";
  return (
    <ul aria-label="Recently assigned patients" className="divide-y">
      {data.recentPatients.map((patient, index) => (
        <li
          className="flex flex-wrap items-center gap-x-4 gap-y-3 px-6 py-4 transition-colors duration-150 ease-out hover:bg-background"
          key={patient.patientProfileId}
        >
          <div className="flex min-w-0 flex-1 basis-56 items-center gap-3">
            <InitialsAvatar
              className={cn(
                "size-10 shrink-0 text-xs",
                TONES[index % TONES.length],
              )}
              name={patient.name}
            />
            <div className="min-w-0">
              <p className="flex flex-wrap items-center gap-2">
                <span className="truncate font-semibold text-sm">
                  {patient.name}
                </span>
                <span className="inline-flex shrink-0 items-center whitespace-nowrap rounded-full bg-success-soft px-2.5 py-0.5 font-semibold text-success-foreground text-xs">
                  Active
                </span>
              </p>
              <p className="mt-0.5 text-[13px] text-muted-foreground">
                Assigned <BrowserTime instant={patient.assignedAt} />
              </p>
            </div>
          </div>
          <div className="flex shrink-0 gap-2">
            <Button
              aria-label={`${recordLabel} for ${patient.name}`}
              className="min-h-10 px-3"
              nativeButton={false}
              render={
                <Link
                  href={
                    isDoctor
                      ? doctorPatientPrescriptionsPath(patient.patientProfileId)
                      : assignedPatientDietPlansPath(patient.patientProfileId)
                  }
                  prefetch={false}
                />
              }
              size="sm"
              variant="outline"
            >
              {recordLabel}
            </Button>
            <Button
              aria-label={`Patient overview for ${patient.name}`}
              className="min-h-10 px-3"
              nativeButton={false}
              render={
                <Link
                  href={`${listPath}/${patient.patientProfileId}`}
                  prefetch={false}
                />
              }
              size="sm"
            >
              Review
            </Button>
          </div>
        </li>
      ))}
    </ul>
  );
}

function RecentPatients({
  data,
  isDoctor,
  listPath,
}: {
  data: DashboardData;
  isDoctor: boolean;
  listPath: string;
}) {
  return (
    <section
      aria-labelledby="recent-patients-heading"
      className="overflow-hidden rounded-xl border bg-card text-card-foreground shadow-card [&_[data-slot=state-message]]:rounded-none [&_[data-slot=state-message]]:border-0"
    >
      <div className="flex flex-col justify-between gap-2 border-b px-6 py-4 sm:flex-row sm:items-center">
        <div>
          <h2 className="text-dms-h3" id="recent-patients-heading">
            Recently assigned patients
          </h2>
          <p className="text-[13px] text-muted-foreground leading-5">
            The five most recent current assignments
          </p>
        </div>
        {data?.recentPatients.length ? (
          <Link
            className="inline-flex min-h-11 items-center gap-1 self-start rounded-lg font-semibold text-primary text-xs underline-offset-4 hover:underline sm:self-auto"
            href={listPath}
            prefetch={false}
          >
            View all patients
            <ChevronRight aria-hidden="true" className="size-4" />
          </Link>
        ) : null}
      </div>
      {!data ? (
        <ErrorState
          description="Could not verify assignments. Reload the dashboard to try again."
          heading="h3"
          title="Assignments unavailable"
        />
      ) : data.recentPatients.length ? (
        <PatientTable data={data} isDoctor={isDoctor} listPath={listPath} />
      ) : (
        <EmptyState
          description="No eligible patients assigned. Patients appear here once an administrator assigns them to you."
          heading="h3"
          kind="records"
          primaryAction={
            <Button
              nativeButton={false}
              render={<Link href={listPath} prefetch={false} />}
              size="action"
              variant="outline"
            >
              Open patient directory
            </Button>
          }
          title="No patients yet"
        />
      )}
    </section>
  );
}

export function ClinicianOverview({
  clinicianRole,
  data,
}: {
  clinicianRole: ProfessionalRole;
  data: DashboardData;
}) {
  const isDoctor = clinicianRole === "DOCTOR";
  const listPath = assignedPatientPaths[clinicianRole];
  return (
    <>
      <DashboardSection
        title={isDoctor ? "Patient care overview" : "Nutrition care overview"}
      >
        <div className="grid items-stretch gap-6 sm:grid-cols-2">
          <StatisticCard
            icon={Users}
            label="Patients assigned to me"
            value={data?.patientTotal}
            detail="Patients with a current, eligible assignment."
          />
          <StatisticCard
            icon={isDoctor ? Pill : ClipboardList}
            label={
              isDoctor ? "Prescriptions I issued" : "Diet plans I authored"
            }
            tone="amber"
            value={data?.authoredTotal}
            detail={
              isDoctor
                ? "All prescription records you issued for your currently assigned, eligible patients."
                : "All plan records you authored for your currently assigned, eligible patients, including drafts."
            }
          />
        </div>
      </DashboardSection>
      <div className="grid items-start gap-6 xl:grid-cols-12">
        <div className="min-w-0 xl:col-span-5">
          <QuickActions role={clinicianRole} />
        </div>
        <div className="min-w-0 xl:col-span-7">
          <RecentPatients data={data} isDoctor={isDoctor} listPath={listPath} />
        </div>
      </div>
    </>
  );
}
