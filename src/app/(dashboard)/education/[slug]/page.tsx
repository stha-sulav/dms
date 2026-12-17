import { Suspense } from "react";
import { EducationArticle } from "@/features/education/components/education-pages";
import { FormLoading } from "@/shared/components/loading-state";

export const metadata = {
  title: "Education article | Diabetes Management System",
};

export default function Page({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  return (
    <Suspense fallback={<FormLoading label="Loading article…" />}>
      <EducationArticle params={params} />
    </Suspense>
  );
}
