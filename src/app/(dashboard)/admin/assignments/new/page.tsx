import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { ProtectedAccessMessage } from "@/features/authorization/components/protected-access-message";
import { NewAssignmentForm } from "@/features/care-assignments/components/new-assignment-form";
import { getAssignmentAdminAccess } from "@/features/care-assignments/server/assignment-admin-access";
import { FormLoading } from "@/shared/components/loading-state";
import { PageHeader } from "@/shared/components/page-header";

export const metadata: Metadata = {
  title: "New assignment | Diabetes Management System",
};

async function NewAssignment() {
  const access = await getAssignmentAdminAccess();
  if (access.status === "unauthenticated") redirect("/login");
  if (access.status !== "allowed")
    return <ProtectedAccessMessage access={access} />;
  return <NewAssignmentForm />;
}

export default function NewAssignmentPage() {
  return (
    <>
      <PageHeader
        title="New assignment"
        description="Choose an eligible patient and professional to create a pending relationship."
      />
      <Suspense fallback={<FormLoading />}>
        <NewAssignment />
      </Suspense>
    </>
  );
}
