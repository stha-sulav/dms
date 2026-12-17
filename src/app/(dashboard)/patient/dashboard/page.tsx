import type { Metadata } from "next";
import {
  DashboardEntry,
  getDashboardEntryData,
} from "@/features/authorization/components/dashboard-entry";
import { PatientOverview } from "@/features/dashboards/patient-overview";
import { readPatientDashboard } from "@/features/dashboards/server/patient-dashboard";
import { PatientProfileReminder } from "@/features/patients/components/patient-profile-reminder";
import { getOwnOnboardingState } from "@/features/patients/server/patient-profile-service";

export const metadata: Metadata = {
  title: "Patient dashboard | Diabetes Management System",
};

export default async function PatientDashboardPage() {
  const entry = await getDashboardEntryData("PATIENT");
  const [onboarding, data] =
    entry.access.status === "allowed"
      ? await Promise.all([getOwnOnboardingState(), readPatientDashboard()])
      : [];
  return (
    <DashboardEntry entry={entry}>
      {onboarding?.status === "ready" && !onboarding.complete && (
        <PatientProfileReminder />
      )}
      {onboarding?.status === "unavailable" && (
        <p className="text-dms-secondary text-muted-foreground">
          Health profile setup status is temporarily unavailable.
        </p>
      )}
      {data && <PatientOverview data={data} />}
    </DashboardEntry>
  );
}
