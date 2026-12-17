import type { Metadata } from "next";
import {
  DashboardEntry,
  getDashboardEntryData,
} from "@/features/authorization/components/dashboard-entry";
import { DoctorOverview } from "@/features/dashboards/doctor-overview";
import { readClinicianDashboard } from "@/features/dashboards/server/clinician-dashboard";

export const metadata: Metadata = {
  title: "Doctor dashboard | Diabetes Management System",
};

export default async function DoctorDashboardPage() {
  const entry = await getDashboardEntryData("DOCTOR");
  const data =
    entry.access.status === "allowed"
      ? await readClinicianDashboard("DOCTOR")
      : undefined;
  return (
    <DashboardEntry entry={entry}>
      {entry.access.status === "allowed" && <DoctorOverview data={data} />}
    </DashboardEntry>
  );
}
