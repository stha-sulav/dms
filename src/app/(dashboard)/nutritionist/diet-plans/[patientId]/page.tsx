import type { Metadata } from "next";
import { Suspense } from "react";
import { AssignedPatientDietPlans } from "@/features/diet-plans/components/diet-plan-pages";
import { FormLoading } from "@/shared/components/loading-state";
import { PageHeader } from "@/shared/components/page-header";

export const metadata: Metadata = {
  title: "Patient Diet Plans | Diabetes Management System",
};

export default function Page({
  params,
  searchParams,
}: {
  params: Promise<{ patientId: string }>;
  searchParams: Promise<{ page?: string | string[] }>;
}) {
  return (
    <>
      <PageHeader hideTitle title="Patient Diet Plans" />
      <Suspense fallback={<FormLoading label="Loading diet plans…" />}>
        <AssignedPatientDietPlans params={params} searchParams={searchParams} />
      </Suspense>
    </>
  );
}
