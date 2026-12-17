import type { Metadata } from "next";
import { Suspense } from "react";
import { NutritionistDietPlanDirectory } from "@/features/diet-plans/components/diet-plan-pages";
import { TableLoading } from "@/shared/components/loading-state";
import { PageHeader } from "@/shared/components/page-header";

export const metadata: Metadata = {
  title: "Diet Plans | Diabetes Management System",
};

export default function Page() {
  return (
    <>
      <PageHeader
        title="Diet Plans"
        description="Choose an assigned patient."
      />
      <Suspense fallback={<TableLoading />}>
        <NutritionistDietPlanDirectory />
      </Suspense>
    </>
  );
}
