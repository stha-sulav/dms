import type { Metadata } from "next";
import {
  DashboardEntry,
  getDashboardEntryData,
} from "@/features/authorization/components/dashboard-entry";
import { NutritionistOverview } from "@/features/dashboards/nutritionist-overview";
import { readClinicianDashboard } from "@/features/dashboards/server/clinician-dashboard";

export const metadata: Metadata = {
  title: "Nutritionist dashboard | Diabetes Management System",
};

export default async function NutritionistDashboardPage() {
  const entry = await getDashboardEntryData("NUTRITIONIST");
  const data =
    entry.access.status === "allowed"
      ? await readClinicianDashboard("NUTRITIONIST")
      : undefined;
  return (
    <DashboardEntry entry={entry}>
      {entry.access.status === "allowed" && (
        <NutritionistOverview data={data} />
      )}
    </DashboardEntry>
  );
}
