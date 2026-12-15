import {
  ChartNoAxesColumn,
  ClipboardList,
  MessageSquare,
  UsersRound,
  Utensils,
} from "lucide-react";
import {
  ChartContainer,
  DashboardSection,
  DashboardTopics,
  StatisticCard,
} from "@/shared/components/dashboard-presentation";

export function NutritionistOverview() {
  return (
    <>
      <DashboardSection title="Nutrition overview">
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
          <StatisticCard icon={UsersRound} label="Assigned patients" />
          <StatisticCard icon={Utensils} label="Meal tracking overview" />
          <StatisticCard icon={ClipboardList} label="Diet plans" />
        </div>
      </DashboardSection>
      <DashboardTopics
        title="Nutrition care"
        topics={[
          { title: "Nutritional analysis", icon: ChartNoAxesColumn },
          { title: "Dietary recommendations", icon: MessageSquare },
        ]}
      />
      <ChartContainer
        title="Patient progress"
        description="A time-based view of nutrition records for assigned patients."
        unavailableDescription="Progress trends will appear when nutrition modules are available."
      />
    </>
  );
}
