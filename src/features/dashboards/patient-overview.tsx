import {
  Activity,
  BookOpen,
  ClipboardList,
  Footprints,
  MessageSquare,
  Pill,
} from "lucide-react";
import Link from "next/link";
import { careTeamPath } from "@/features/care-assignments/care-team-types";
import { mealsPath } from "@/features/meals/meal-fields";
import { patientPrescriptionsPath } from "@/features/prescriptions/prescription-paths";
import {
  ChartContainer,
  DashboardSection,
  DashboardTopics,
  QuickActions,
  StatisticCard,
} from "@/shared/components/dashboard-presentation";
import { Button } from "@/shared/components/ui/button";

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
        actions={
          <QuickActions label="Daily care shortcuts">
            <Button
              nativeButton={false}
              render={<Link href={careTeamPath} prefetch={false} />}
              size="action"
            >
              My Care Team
            </Button>
            <Button
              nativeButton={false}
              render={<Link href={mealsPath} prefetch={false} />}
              size="action"
            >
              Meal Tracking
            </Button>
            <Button
              nativeButton={false}
              render={<Link href={patientPrescriptionsPath} prefetch={false} />}
              size="action"
            >
              Prescriptions
            </Button>
          </QuickActions>
        }
        topics={[
          { title: "Diet plans", icon: ClipboardList },
          { title: "Medical feedback", icon: MessageSquare },
          { title: "Educational resources", icon: BookOpen },
        ]}
      />
    </>
  );
}
