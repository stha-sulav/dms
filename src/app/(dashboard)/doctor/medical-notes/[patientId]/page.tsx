import type { Metadata } from "next";
import { Suspense } from "react";
import { DoctorPatientMedicalNotes } from "@/features/medical-notes/components/medical-note-pages";
import { FormLoading } from "@/shared/components/loading-state";
import { PageHeader } from "@/shared/components/page-header";

export const metadata: Metadata = {
  title: "Patient Medical Notes | Diabetes Management System",
};

export default function Page({
  params,
  searchParams,
}: PageProps<"/doctor/medical-notes/[patientId]">) {
  return (
    <>
      <PageHeader title="Patient Medical Notes" />
      <Suspense fallback={<FormLoading label="Loading medical notes…" />}>
        <DoctorPatientMedicalNotes
          params={params}
          searchParams={searchParams}
        />
      </Suspense>
    </>
  );
}
