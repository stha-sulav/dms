import type { Metadata } from "next";
import { PatientHealthPage } from "@/features/patients/components/patient-health-page";

export const metadata: Metadata = {
  title: "Health profile | Diabetes Management System",
};

export default function PatientProfilePage() {
  return <PatientHealthPage mode="profile" />;
}
