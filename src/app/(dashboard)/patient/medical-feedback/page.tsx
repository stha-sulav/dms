import type { Metadata } from "next";
import { Suspense } from "react";
import { PatientMedicalFeedback } from "@/features/medical-notes/components/medical-note-pages";
import { FormLoading } from "@/shared/components/loading-state";
import { PageHeader } from "@/shared/components/page-header";

export const metadata: Metadata = {
  title: "Medical Feedback | Diabetes Management System",
};

export default function Page({
  searchParams,
}: PageProps<"/patient/medical-feedback">) {
  return (
    <>
      <PageHeader
        title="Medical Feedback"
        description="Read guidance your care providers shared with you."
      />
      <Suspense fallback={<FormLoading label="Loading medical feedback…" />}>
        <PatientMedicalFeedback searchParams={searchParams} />
      </Suspense>
    </>
  );
}
