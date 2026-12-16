import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { ProtectedAccessMessage } from "@/features/authorization/components/protected-access-message";
import { initialAssignmentFilters } from "@/features/care-assignments/admin-assignment-types";
import { AssignmentDirectoryView } from "@/features/care-assignments/components/assignment-directory-view";
import { listAssignments } from "@/features/care-assignments/server/assignment-directory";
import { TableLoading } from "@/shared/components/loading-state";
import { PageHeader } from "@/shared/components/page-header";

export const metadata: Metadata = {
  title: "Care assignments | Diabetes Management System",
};

async function Directory() {
  const result = await listAssignments(initialAssignmentFilters);
  if (result.status === "unauthenticated") redirect("/login");
  if (result.status === "renewable" || result.status === "forbidden")
    return <ProtectedAccessMessage access={{ status: result.status }} />;
  return <AssignmentDirectoryView initial={result} />;
}

export default function AdminAssignmentsPage() {
  return (
    <>
      <PageHeader
        title="Care assignments"
        description="Manage patient relationships with doctors and nutritionists."
      />
      <Suspense fallback={<TableLoading />}>
        <Directory />
      </Suspense>
    </>
  );
}
