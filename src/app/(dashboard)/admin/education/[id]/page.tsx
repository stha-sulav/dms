import { Suspense } from "react";
import { EducationEditor } from "@/features/education/components/education-pages";
import { FormLoading } from "@/shared/components/loading-state";

export const metadata = { title: "Edit article | Diabetes Management System" };

export default function Page({ params }: { params: Promise<{ id: string }> }) {
  return (
    <Suspense fallback={<FormLoading label="Loading article editor…" />}>
      <EducationEditor params={params} />
    </Suspense>
  );
}
