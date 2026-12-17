import type { Metadata } from "next";
import {
  DashboardEntry,
  getDashboardEntryData,
} from "@/features/authorization/components/dashboard-entry";
import { AdminOverview } from "@/features/dashboards/admin-overview";
import { readAdminDashboard } from "@/features/dashboards/server/admin-dashboard";

export const metadata: Metadata = {
  title: "Administrator dashboard | Diabetes Management System",
};

export default async function AdministratorDashboardPage() {
  const entry = await getDashboardEntryData("ADMIN");
  const data =
    entry.access.status === "allowed" ? await readAdminDashboard() : undefined;
  return (
    <DashboardEntry entry={entry}>
      {entry.access.status === "allowed" && <AdminOverview data={data} />}
    </DashboardEntry>
  );
}
