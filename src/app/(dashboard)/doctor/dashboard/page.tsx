import type { Metadata } from "next";
import {
  DashboardEntry,
  getDashboardEntryData,
} from "@/features/authorization/components/dashboard-entry";

export const metadata: Metadata = {
  title: "Doctor dashboard | Diabetes Management System",
};

export default async function DoctorDashboardPage() {
  const entry = await getDashboardEntryData("DOCTOR");
  return <DashboardEntry entry={entry} />;
}
