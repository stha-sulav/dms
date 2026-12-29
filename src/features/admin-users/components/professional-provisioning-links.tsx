import { UserPlus } from "lucide-react";
import Link from "next/link";
import { getPermissionAccess } from "@/features/authorization/server/authorization";
import { buttonVariants } from "@/shared/components/ui/button";
import { professionalProvisioningEnabled } from "../server/professional-provisioning";

export async function canShowProfessionalProvisioningLinks() {
  if (!professionalProvisioningEnabled()) return false;
  const access = await getPermissionAccess("users:manage", {
    requireEnabled: true,
  });
  return access.status === "allowed" && access.role === "ADMIN";
}

export function AddProfessionalUserLink({ label }: { label: string }) {
  return (
    <Link
      className={buttonVariants({ size: "action" })}
      href="/admin/users/new"
      prefetch={false}
    >
      <UserPlus aria-hidden="true" />
      {label}
    </Link>
  );
}

export function ProvisioningOperationsLink() {
  return (
    <Link
      className={buttonVariants({ size: "action", variant: "outline" })}
      href="/admin/users/provisioning"
      prefetch={false}
    >
      Unresolved provisioning operations
    </Link>
  );
}
