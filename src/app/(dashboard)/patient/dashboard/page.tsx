import type { Metadata } from "next";
import {
  DashboardEntry,
  getDashboardEntryData,
} from "@/features/authorization/components/dashboard-entry";
import { PatientOverview } from "@/features/dashboards/patient-overview";
import { PatientProfileReminder } from "@/features/patients/components/patient-profile-reminder";
import { getOwnOnboardingState } from "@/features/patients/server/patient-profile-service";

export const metadata: Metadata = {
  title: "Patient dashboard | Diabetes Management System",
};

export default async function PatientDashboardPage() {
  const entry = await getDashboardEntryData("PATIENT");
  const onboarding =
    entry.access.status === "allowed"
      ? await getOwnOnboardingState()
      : undefined;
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
      <PatientOverview />
    </DashboardEntry>
  );
}
