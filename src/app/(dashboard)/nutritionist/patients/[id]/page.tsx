import type { Metadata } from "next";
import { AssignedPatientOverviewPage } from "@/features/care-assignments/components/assigned-patient-pages";

export const metadata: Metadata = {
  title: "Patient Overview | Diabetes Management System",
};

export default function Page({ params }: { params: Promise<{ id: string }> }) {
  return (
    <AssignedPatientOverviewPage routeRole="NUTRITIONIST" params={params} />
  );
}
