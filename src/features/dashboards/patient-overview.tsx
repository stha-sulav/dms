import {
  Activity,
  BookOpen,
  ClipboardList,
  Footprints,
  MessageSquare,
  Pill,
  Utensils,
} from "lucide-react";
import {
  ChartContainer,
  DashboardSection,
  DashboardTopics,
  StatisticCard,
} from "@/shared/components/dashboard-presentation";

export function PatientOverview() {
  return (
    <>
      <DashboardSection title="Personal health overview">
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
          <StatisticCard icon={Activity} label="Blood glucose tracking" />
          <StatisticCard icon={Footprints} label="Exercise and activity" />
          <StatisticCard icon={Pill} label="Medication adherence" />
        </div>
      </DashboardSection>
      <ChartContainer
        title="Health trends"
        description="A time-based view of your health records."
        unavailableDescription="Trends will appear when health tracking is available."
      />
      <DashboardTopics
        title="Daily care and resources"
        topics={[
          { title: "Meal and nutrition tracking", icon: Utensils },
          { title: "Prescriptions", icon: Pill },
          { title: "Diet plans", icon: ClipboardList },
          { title: "Medical feedback", icon: MessageSquare },
          { title: "Educational resources", icon: BookOpen },
        ]}
      />
    </>
  );
}
