import type { Metadata } from "next";
import { Suspense } from "react";
import { MyReports } from "@/features/reports/components/my-reports";
import { FormLoading } from "@/shared/components/loading-state";
import { PageHeader } from "@/shared/components/page-header";

export const metadata: Metadata = {
  title: "My Reports | Diabetes Management System",
};

export default function PatientReportsPage({
  searchParams,
}: {
  searchParams: Promise<{
    after?: string | string[];
    report?: string | string[];
  }>;
}) {
  return (
    <>
      <PageHeader hideTitle title="My Reports" />
      <Suspense fallback={<FormLoading label="Loading reports…" />}>
        <MyReports searchParams={searchParams} />
      </Suspense>
    </>
  );
}
