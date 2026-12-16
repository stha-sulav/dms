import type { Metadata } from "next";
import { PatientHealthPage } from "@/features/patients/components/patient-health-page";

export const metadata: Metadata = {
  title: "Complete your health profile | Diabetes Management System",
};

export default function PatientOnboardingPage() {
  return <PatientHealthPage mode="onboarding" />;
}
