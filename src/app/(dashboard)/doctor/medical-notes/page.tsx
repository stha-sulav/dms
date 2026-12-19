import type { Metadata } from "next";
import { Suspense } from "react";
import { DoctorMedicalNotesDirectory } from "@/features/medical-notes/components/medical-note-pages";
import { TableLoading } from "@/shared/components/loading-state";
import { PageHeader } from "@/shared/components/page-header";

export const metadata: Metadata = {
  title: "Medical Notes | Diabetes Management System",
};

export default function Page() {
  return (
    <>
      <PageHeader hideTitle title="Medical Notes" />
      <Suspense fallback={<TableLoading />}>
        <DoctorMedicalNotesDirectory />
      </Suspense>
    </>
  );
}
