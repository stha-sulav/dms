import { Suspense } from "react";
import {
  EducationDirectory,
  type EducationSearch,
} from "@/features/education/components/education-pages";
import { FormLoading } from "@/shared/components/loading-state";

export const metadata = { title: "Education | Diabetes Management System" };

export default function Page({
  searchParams,
}: {
  searchParams: EducationSearch;
}) {
  return (
    <Suspense fallback={<FormLoading label="Loading education…" />}>
      <EducationDirectory searchParams={searchParams} view="reader" />
    </Suspense>
  );
}
