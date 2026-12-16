import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { ProtectedAccessMessage } from "@/features/authorization/components/protected-access-message";
import {
  CareTeamLoading,
  CareTeamView,
} from "@/features/care-assignments/components/care-team-view";
import { listMyCareTeam } from "@/features/care-assignments/server/care-team-service";
import { PageHeader } from "@/shared/components/page-header";

export const metadata: Metadata = {
  title: "My Care Team | Diabetes Management System",
};

async function CareTeam() {
  const result = await listMyCareTeam();
  if (result.status === "unauthenticated") redirect("/login");
  if (result.status === "forbidden" || result.status === "renewable")
    return <ProtectedAccessMessage access={{ status: result.status }} />;
  return <CareTeamView initial={result} />;
}

export default function PatientCareTeamPage() {
  return (
    <>
      <PageHeader
        title="My Care Team"
        description="View the healthcare professionals currently assigned to your care."
      />
      <Suspense fallback={<CareTeamLoading />}>
        <CareTeam />
      </Suspense>
    </>
  );
}
