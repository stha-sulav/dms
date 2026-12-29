import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { initialFilters } from "@/features/admin-users/admin-user-types";
import { AdminUserDirectoryView } from "@/features/admin-users/components/admin-user-directory-view";
import {
  AddProfessionalUserLink,
  canShowProfessionalProvisioningLinks,
  ProvisioningOperationsLink,
} from "@/features/admin-users/components/professional-provisioning-links";
import { listUsers } from "@/features/admin-users/server/admin-user-directory";
import { ProtectedAccessMessage } from "@/features/authorization/components/protected-access-message";
import { TableLoading } from "@/shared/components/loading-state";
import { PageHeader } from "@/shared/components/page-header";

export const metadata: Metadata = {
  title: "User management | Diabetes Management System",
};

async function DirectoryHeader() {
  const showProvisioning = await canShowProfessionalProvisioningLinks();

  return (
    <PageHeader
      hideTitle
      title="User management"
      primaryAction={
        showProvisioning ? <AddProfessionalUserLink label="Add User" /> : null
      }
      secondaryActions={
        showProvisioning ? <ProvisioningOperationsLink /> : null
      }
    />
  );
}

async function Directory() {
  const access = await listUsers(initialFilters);
  if (access.status === "unauthenticated") redirect("/login");
  if (access.status === "invalid-filters")
    throw new Error("Invalid initial directory filters");
  if (access.status !== "authorized")
    return <ProtectedAccessMessage access={access} />;
  return <AdminUserDirectoryView initial={access.result} />;
}

export default function AdminUsersPage() {
  return (
    <div className="min-w-0">
      <Suspense fallback={<PageHeader hideTitle title="User management" />}>
        <DirectoryHeader />
      </Suspense>
      <Suspense fallback={<TableLoading />}>
        <Directory />
      </Suspense>
    </div>
  );
}
