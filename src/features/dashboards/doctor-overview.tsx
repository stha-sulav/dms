import { Activity, ClipboardList, Pill, UsersRound } from "lucide-react";
import {
  DashboardSection,
  DashboardTopics,
  StatisticCard,
} from "@/shared/components/dashboard-presentation";
import { EmptyState } from "@/shared/components/feedback-states";

export function DoctorOverview() {
  return (
    <>
      <DashboardSection title="Patient health overview">
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
          <StatisticCard icon={UsersRound} label="Assigned patients" />
          <StatisticCard icon={Activity} label="Blood glucose monitoring" />
          <StatisticCard icon={Pill} label="Medication adherence monitoring" />
        </div>
      </DashboardSection>
      <DashboardTopics
        title="Patient care"
        topics={[
          { title: "Prescription management", icon: Pill },
          { title: "Medical notes and feedback", icon: ClipboardList },
        ]}
      />
      <DashboardSection title="Recent patient activity">
        <EmptyState
          description="This overview will be available when patient activity modules are connected."
          heading="h3"
          kind="unavailable"
          title="Activity overview unavailable"
        />
      </DashboardSection>
    </>
  );
}
