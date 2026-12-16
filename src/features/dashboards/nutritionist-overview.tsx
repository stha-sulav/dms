import {
  ChartNoAxesColumn,
  ClipboardList,
  MessageSquare,
  Utensils,
} from "lucide-react";
import Link from "next/link";
import { assignedPatientPaths } from "@/features/care-assignments/assigned-patient-types";
import {
  ChartContainer,
  DashboardSection,
  DashboardTopics,
  QuickActions,
  StatisticCard,
} from "@/shared/components/dashboard-presentation";
import { Button } from "@/shared/components/ui/button";

export function NutritionistOverview() {
  return (
    <>
      <DashboardSection title="Nutrition overview">
        <QuickActions label="Nutrition care shortcuts">
          <Button
            nativeButton={false}
            render={
              <Link href={assignedPatientPaths.NUTRITIONIST} prefetch={false} />
            }
            size="action"
          >
            My Patients
          </Button>
        </QuickActions>
        <div className="grid gap-4 sm:grid-cols-2">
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
