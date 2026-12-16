import { Suspense } from "react";
import { ProfessionalProvisioningPage } from "@/features/admin-users/components/professional-provisioning-page";
import { TableLoading } from "@/shared/components/loading-state";

async function ProvisioningList({
  searchParams,
}: {
  searchParams: Promise<{ before?: string | string[] }>;
}) {
  const { before } = await searchParams;
  return <ProfessionalProvisioningPage mode="list" before={before} />;
}

export default function ProfessionalProvisioningListPage({
  searchParams,
}: {
  searchParams: Promise<{ before?: string | string[] }>;
}) {
  return (
    <Suspense fallback={<TableLoading />}>
      <ProvisioningList searchParams={searchParams} />
    </Suspense>
  );
}
