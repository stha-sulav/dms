import type { Metadata } from "next";
import {
  DashboardEntry,
  getDashboardEntryData,
} from "@/features/authorization/components/dashboard-entry";
import { PatientOverview } from "@/features/dashboards/patient-overview";

export const metadata: Metadata = {
  title: "Patient dashboard | Diabetes Management System",
};

export default async function PatientDashboardPage() {
  const entry = await getDashboardEntryData("PATIENT");
  return (
    <DashboardEntry entry={entry}>
      <PatientOverview />
    </DashboardEntry>
  );
}
