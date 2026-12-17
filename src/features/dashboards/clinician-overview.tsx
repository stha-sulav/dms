import { ClipboardList, Pill, Users } from "lucide-react";
import Link from "next/link";
import { assignedPatientPaths } from "@/features/care-assignments/assigned-patient-types";
import type { ProfessionalRole } from "@/features/care-assignments/assignment-types";
import {
  assignedPatientDietPlansPath,
  nutritionistDietPlansPath,
} from "@/features/diet-plans/diet-plan-paths";
import {
  doctorPatientPrescriptionsPath,
  doctorPrescriptionsPath,
} from "@/features/prescriptions/prescription-paths";
import { BrowserTime } from "@/shared/components/browser-time";
import {
  DashboardSection,
  QuickActions,
  StatisticCard,
} from "@/shared/components/dashboard-presentation";
import { DashboardLink } from "./dashboard-link";
import type { readClinicianDashboard } from "./server/clinician-dashboard";

export function ClinicianOverview({
  clinicianRole,
  data,
}: {
  clinicianRole: ProfessionalRole;
  data: Awaited<ReturnType<typeof readClinicianDashboard>>;
}) {
  const isDoctor = clinicianRole === "DOCTOR";
  const listPath = assignedPatientPaths[clinicianRole];
  return (
    <>
      <DashboardSection
        title={isDoctor ? "Patient care overview" : "Nutrition care overview"}
      >
        <div className="grid gap-4 sm:grid-cols-2">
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
            value={data?.authoredTotal}
            detail={
              isDoctor
                ? "All prescription records you issued for your currently assigned, eligible patients."
                : "All plan records you authored for your currently assigned, eligible patients, including drafts."
            }
          />
        </div>
        <QuickActions label="Patient care shortcuts">
          <DashboardLink href={listPath}>My Patients</DashboardLink>
          <DashboardLink
            href={
              isDoctor ? doctorPrescriptionsPath : nutritionistDietPlansPath
            }
          >
            {isDoctor ? "Prescriptions" : "Diet Plans"}
          </DashboardLink>
        </QuickActions>
      </DashboardSection>
      <DashboardSection title="Recently assigned patients">
        {!data?.recentPatients.length ? (
          <p className="text-dms-secondary text-muted-foreground">
            {data
              ? "No eligible patients assigned."
              : "Could not verify assignments. Reload the dashboard to try again."}
          </p>
        ) : (
          <ul className="divide-y rounded-xl border bg-card">
            {data.recentPatients.map((patient) => (
              <li
                key={patient.patientProfileId}
                className="flex flex-wrap items-center justify-between gap-2 p-4"
              >
                <Link
                  href={`${listPath}/${patient.patientProfileId}`}
                  prefetch={false}
                  className="wrap-anywhere font-medium text-primary underline underline-offset-4"
                >
                  {patient.name}
                </Link>
                <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-dms-secondary">
                  <span className="text-muted-foreground">
                    Assigned <BrowserTime instant={patient.assignedAt} />
                  </span>
                  <Link
                    aria-label={`${isDoctor ? "Prescriptions" : "Diet plans"} for ${patient.name}`}
                    className="text-primary underline underline-offset-4"
                    href={
                      isDoctor
                        ? doctorPatientPrescriptionsPath(
                            patient.patientProfileId,
                          )
                        : assignedPatientDietPlansPath(patient.patientProfileId)
                    }
                    prefetch={false}
                  >
                    {isDoctor ? "Prescriptions" : "Diet plans"}
                  </Link>
                </div>
              </li>
            ))}
          </ul>
        )}
      </DashboardSection>
    </>
  );
}
