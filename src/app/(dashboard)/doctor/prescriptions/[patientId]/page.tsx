import type { Metadata } from "next";
import { Suspense } from "react";
import { DoctorPatientPrescriptions } from "@/features/prescriptions/components/prescription-pages";
import { FormLoading } from "@/shared/components/loading-state";
import { PageHeader } from "@/shared/components/page-header";

export const metadata: Metadata = {
  title: "Patient Prescriptions | Diabetes Management System",
};

export default function Page({
  params,
  searchParams,
}: PageProps<"/doctor/prescriptions/[patientId]">) {
  return (
    <>
      <PageHeader hideTitle title="Patient Prescriptions" />
      <Suspense fallback={<FormLoading label="Loading prescriptions…" />}>
        <DoctorPatientPrescriptions
          params={params}
          searchParams={searchParams}
        />
      </Suspense>
    </>
  );
}
