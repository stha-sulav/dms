import { Users } from "lucide-react";
import { professionalProvisioningEnabled } from "@/features/admin-users/server/professional-provisioning";
import {
  DashboardSection,
  QuickActions,
  StatisticCard,
} from "@/shared/components/dashboard-presentation";
import { DashboardLink } from "./dashboard-link";
import type { readAdminDashboard } from "./server/admin-dashboard";

export function AdminOverview({
  data,
}: {
  data: Awaited<ReturnType<typeof readAdminDashboard>>;
}) {
  return (
    <DashboardSection
      title="Care assignment overview"
      description="Each care assignment is counted once under its recorded status."
    >
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
        <StatisticCard
          icon={Users}
          label="Active assignments"
          value={data?.ACTIVE}
        />
        <StatisticCard
          icon={Users}
          label="Pending assignments"
          value={data?.PENDING}
        />
        <StatisticCard
          icon={Users}
          label="Revoked assignments"
          value={data?.REVOKED}
        />
      </div>
      <QuickActions label="Administration shortcuts">
        <DashboardLink href="/admin/assignments">
          Care Assignments
        </DashboardLink>
        <DashboardLink href="/admin/users">Manage users</DashboardLink>
        {professionalProvisioningEnabled() && (
          <DashboardLink href="/admin/users/new">
            Create professional account
          </DashboardLink>
        )}
      </QuickActions>
    </DashboardSection>
  );
}
