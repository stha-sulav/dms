import type { Metadata } from "next";
import {
  DashboardEntry,
  getDashboardEntryData,
} from "@/features/authorization/components/dashboard-entry";
import { AdminOverview } from "@/features/dashboards/admin-overview";

export const metadata: Metadata = {
  title: "Administrator dashboard | Diabetes Management System",
};

export default async function AdministratorDashboardPage() {
  const entry = await getDashboardEntryData("ADMIN");
  return (
    <DashboardEntry entry={entry}>
      <AdminOverview />
    </DashboardEntry>
  );
}
