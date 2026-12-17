import type { Metadata } from "next";
import { Suspense } from "react";
import { DoctorPrescriptionDirectory } from "@/features/prescriptions/components/prescription-pages";
import { TableLoading } from "@/shared/components/loading-state";
import { PageHeader } from "@/shared/components/page-header";

export const metadata: Metadata = {
  title: "Prescriptions | Diabetes Management System",
};

export default function Page() {
  return (
    <>
      <PageHeader
        title="Prescriptions"
        description="Choose an assigned patient to manage their prescriptions."
      />
      <Suspense fallback={<TableLoading />}>
        <DoctorPrescriptionDirectory />
      </Suspense>
    </>
  );
}
