import type { Metadata } from "next";
import { Suspense } from "react";
import {
  AddProfessionalUserLink,
  canShowProfessionalProvisioningLinks,
  ProvisioningOperationsLink,
} from "@/features/admin-users/components/professional-provisioning-links";
import {
  DashboardEntry,
  getDashboardEntryData,
} from "@/features/authorization/components/dashboard-entry";
import { AdminOverview } from "@/features/dashboards/admin-overview";
import { readAdminDashboard } from "@/features/dashboards/server/admin-dashboard";
import { CardLoading } from "@/shared/components/loading-state";

export const metadata: Metadata = {
  title: "Administrator dashboard | Diabetes Management System",
};

async function DashboardOverview() {
  return <AdminOverview data={await readAdminDashboard()} />;
}

export default async function AdministratorDashboardPage() {
  const entry = await getDashboardEntryData("ADMIN");
  const showProvisioning =
    entry.access.status === "allowed" &&
    (await canShowProfessionalProvisioningLinks());

  return (
    <DashboardEntry
      actions={
        showProvisioning ? (
          <>
            <AddProfessionalUserLink label="Create professional account" />
            <ProvisioningOperationsLink />
          </>
        ) : null
      }
      entry={entry}
    >
      {entry.access.status === "allowed" && (
        <Suspense fallback={<CardLoading />}>
          <DashboardOverview />
        </Suspense>
      )}
    </DashboardEntry>
  );
}
