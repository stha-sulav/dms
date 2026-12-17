import { Suspense } from "react";
import { EducationEditor } from "@/features/education/components/education-pages";
import { FormLoading } from "@/shared/components/loading-state";

export const metadata = { title: "New article | Diabetes Management System" };

export default function Page() {
  return (
    <Suspense fallback={<FormLoading label="Loading article editor…" />}>
      <EducationEditor />
    </Suspense>
  );
}
