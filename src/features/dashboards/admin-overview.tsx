import { BookOpen } from "lucide-react";
import Link from "next/link";
import { professionalProvisioningEnabled } from "@/features/admin-users/server/professional-provisioning";
import {
  DashboardSection,
  DashboardTopics,
  QuickActions,
} from "@/shared/components/dashboard-presentation";
import { EmptyState } from "@/shared/components/feedback-states";
import { Button } from "@/shared/components/ui/button";

export function AdminOverview() {
  return (
    <>
      <DashboardSection title="User management overview">
        <QuickActions label="User management actions">
          <Button
            nativeButton={false}
            render={<Link href="/admin/users" prefetch={false} />}
            size="action"
          >
            Manage users
          </Button>
          <Button
            nativeButton={false}
            render={<Link href="/admin/assignments" prefetch={false} />}
            size="action"
          >
            Care Assignments
          </Button>
          {professionalProvisioningEnabled() && (
            <Button
              nativeButton={false}
              render={<Link href="/admin/users/new" prefetch={false} />}
              size="action"
            >
              Create professional account
            </Button>
          )}
        </QuickActions>
      </DashboardSection>
      <DashboardTopics
        title="Administration"
        topics={[{ title: "Educational content management", icon: BookOpen }]}
      />
      <DashboardSection title="Administrative statistics">
        <EmptyState
          description="Account and assignment summaries will be available when administrative reporting is connected."
          heading="h3"
          kind="unavailable"
          title="Reporting unavailable"
        />
      </DashboardSection>
    </>
  );
}
