import type { Metadata } from "next";
import { Suspense } from "react";
import { PatientDietPlans } from "@/features/diet-plans/components/diet-plan-pages";
import { FormLoading } from "@/shared/components/loading-state";
import { PageHeader } from "@/shared/components/page-header";

export const metadata: Metadata = {
  title: "My Diet Plans | Diabetes Management System",
};

export default function Page({
  searchParams,
}: {
  searchParams: Promise<{ page?: string | string[] }>;
}) {
  return (
    <>
      <PageHeader hideTitle title="Diet Plans" />
      <Suspense fallback={<FormLoading label="Loading diet plans…" />}>
        <PatientDietPlans searchParams={searchParams} />
      </Suspense>
    </>
  );
}
