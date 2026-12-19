import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { initialFilters } from "@/features/admin-users/admin-user-types";
import { AdminUserDirectoryView } from "@/features/admin-users/components/admin-user-directory-view";
import { listUsers } from "@/features/admin-users/server/admin-user-directory";
import { professionalProvisioningEnabled } from "@/features/admin-users/server/professional-provisioning";
import { ProtectedAccessMessage } from "@/features/authorization/components/protected-access-message";
import { TableLoading } from "@/shared/components/loading-state";
import { PageHeader } from "@/shared/components/page-header";

export const metadata: Metadata = {
  title: "User management | Diabetes Management System",
};

async function Directory() {
  const access = await listUsers(initialFilters);
  if (access.status === "unauthenticated") redirect("/login");
  if (access.status === "invalid-filters")
    throw new Error("Invalid initial directory filters");
  if (access.status !== "authorized")
    return <ProtectedAccessMessage access={access} />;
  return (
    <>
      {professionalProvisioningEnabled() && (
        <div className="mb-4 flex flex-wrap gap-4 text-sm">
          <Link className="underline" href="/admin/users/new">
            Create professional account
          </Link>
          <Link className="underline" href="/admin/users/provisioning">
            Unresolved provisioning operations
          </Link>
        </div>
      )}
      <AdminUserDirectoryView initial={access.result} />
    </>
  );
}

export default function AdminUsersPage() {
  return (
    <div className="min-w-0">
      <PageHeader hideTitle title="User management" />
      <Suspense fallback={<TableLoading />}>
        <Directory />
      </Suspense>
    </div>
  );
}
