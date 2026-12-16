import { Suspense } from "react";
import { ProfessionalProvisioningPage } from "@/features/admin-users/components/professional-provisioning-page";
import { FormLoading } from "@/shared/components/loading-state";

async function ProvisioningDetail({
  params,
}: {
  params: Promise<{ operationId: string }>;
}) {
  const { operationId } = await params;
  return <ProfessionalProvisioningPage mode="detail" id={operationId} />;
}

export default function ProfessionalProvisioningDetailPage({
  params,
}: {
  params: Promise<{ operationId: string }>;
}) {
  return (
    <Suspense fallback={<FormLoading label="Loading provisioning operation" />}>
      <ProvisioningDetail params={params} />
    </Suspense>
  );
}
