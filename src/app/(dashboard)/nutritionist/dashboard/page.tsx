import type { Metadata } from "next";
import {
  DashboardEntry,
  getDashboardEntryData,
} from "@/features/authorization/components/dashboard-entry";

export const metadata: Metadata = {
  title: "Nutritionist dashboard | Diabetes Management System",
};

export default async function NutritionistDashboardPage() {
  const entry = await getDashboardEntryData("NUTRITIONIST");
  return <DashboardEntry entry={entry} />;
}
