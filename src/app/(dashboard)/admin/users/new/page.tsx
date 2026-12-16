import { Suspense } from "react";
import { ProfessionalProvisioningPage } from "@/features/admin-users/components/professional-provisioning-page";
import { FormLoading } from "@/shared/components/loading-state";

export default function NewProfessionalPage() {
  return (
    <Suspense
      fallback={<FormLoading label="Loading professional account form" />}
    >
      <ProfessionalProvisioningPage mode="create" />
    </Suspense>
  );
}
