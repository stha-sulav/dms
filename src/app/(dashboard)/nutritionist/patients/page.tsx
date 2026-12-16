import type { Metadata } from "next";
import { MyPatientsPage } from "@/features/care-assignments/components/assigned-patient-pages";

export const metadata: Metadata = {
  title: "My Patients | Diabetes Management System",
};

export default function Page() {
  return <MyPatientsPage routeRole="NUTRITIONIST" />;
}
