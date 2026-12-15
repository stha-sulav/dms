import type { Metadata } from "next";
import {
  DashboardEntry,
  getDashboardEntryData,
} from "@/features/authorization/components/dashboard-entry";
import { NutritionistOverview } from "@/features/dashboards/nutritionist-overview";

export const metadata: Metadata = {
  title: "Nutritionist dashboard | Diabetes Management System",
};

export default async function NutritionistDashboardPage() {
  const entry = await getDashboardEntryData("NUTRITIONIST");
  return (
    <DashboardEntry entry={entry}>
      <NutritionistOverview />
    </DashboardEntry>
  );
}
