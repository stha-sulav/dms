import {
  BookOpen,
  ClipboardList,
  ContactRound,
  Stethoscope,
  UsersRound,
  Utensils,
} from "lucide-react";
import {
  DashboardSection,
  DashboardTopics,
  StatisticCard,
} from "@/shared/components/dashboard-presentation";
import { EmptyState } from "@/shared/components/feedback-states";

export function AdminOverview() {
  return (
    <>
      <DashboardSection title="User management overview">
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
          <StatisticCard icon={UsersRound} label="Patient accounts" />
          <StatisticCard icon={Stethoscope} label="Doctor accounts" />
          <StatisticCard icon={Utensils} label="Nutritionist accounts" />
        </div>
      </DashboardSection>
      <DashboardTopics
        title="Administration"
        topics={[
          { title: "Account status overview", icon: ContactRound },
          { title: "Care assignments", icon: ClipboardList },
          { title: "Educational content management", icon: BookOpen },
        ]}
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
