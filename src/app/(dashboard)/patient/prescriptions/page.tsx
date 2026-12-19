import type { Metadata } from "next";
import { Suspense } from "react";
import { PatientPrescriptions } from "@/features/prescriptions/components/prescription-pages";
import { FormLoading } from "@/shared/components/loading-state";
import { PageHeader } from "@/shared/components/page-header";

export const metadata: Metadata = {
  title: "My Prescriptions | Diabetes Management System",
};

export default function Page({
  searchParams,
}: PageProps<"/patient/prescriptions">) {
  return (
    <>
      <PageHeader hideTitle title="Prescriptions" />
      <Suspense fallback={<FormLoading label="Loading prescriptions…" />}>
        <PatientPrescriptions searchParams={searchParams} />
      </Suspense>
    </>
  );
}
