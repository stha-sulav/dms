import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { ProtectedAccessMessage } from "@/features/authorization/components/protected-access-message";
import { AssignmentDetailsView } from "@/features/care-assignments/components/assignment-details-view";
import { AssignmentLink } from "@/features/care-assignments/components/assignment-display";
import { getAssignmentDetail } from "@/features/care-assignments/server/assignment-service";
import { EmptyState, ErrorState } from "@/shared/components/feedback-states";
import { FormLoading } from "@/shared/components/loading-state";
import { PageHeader } from "@/shared/components/page-header";

export const metadata: Metadata = {
  title: "Assignment details | Diabetes Management System",
};

async function AssignmentDetails({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const result = await getAssignmentDetail(id);
  if (result.status === "unauthenticated") redirect("/login");
  if (result.status === "renewable" || result.status === "forbidden")
    return <ProtectedAccessMessage access={{ status: result.status }} />;
  const back = (
    <AssignmentLink href="/admin/assignments">
      Back to assignments
    </AssignmentLink>
  );
  if (result.status === "not-found" || result.status === "invalid-input") {
    return (
      <EmptyState
        title="Assignment unavailable"
        description="Open a current link from the care assignment directory."
        primaryAction={back}
      />
    );
  }
  if (result.status !== "success") {
    return (
      <ErrorState
        title="Assignment details unavailable"
        description={`Reload the page to try again. Reference ${result.operationId}.`}
        navigation={back}
      />
    );
  }
  return (
    <div className="space-y-5">
      <AssignmentDetailsView assignment={result.assignment} />
      {back}
    </div>
  );
}

export default function AssignmentDetailsPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  return (
    <>
      <PageHeader title="Assignment details" />
      <Suspense fallback={<FormLoading />}>
        <AssignmentDetails params={params} />
      </Suspense>
    </>
  );
}
