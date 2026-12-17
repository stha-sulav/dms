import { Activity, ClipboardList, Pill } from "lucide-react";
import Link from "next/link";
import { assignedPatientPaths } from "@/features/care-assignments/assigned-patient-types";
import { doctorPrescriptionsPath } from "@/features/prescriptions/prescription-paths";
import {
  DashboardSection,
  DashboardTopics,
  QuickActions,
  StatisticCard,
} from "@/shared/components/dashboard-presentation";
import { EmptyState } from "@/shared/components/feedback-states";
import { Button } from "@/shared/components/ui/button";

export function DoctorOverview() {
  return (
    <>
      <DashboardSection title="Patient health overview">
        <QuickActions label="Patient care shortcuts">
          <Button
            nativeButton={false}
            render={
              <Link href={assignedPatientPaths.DOCTOR} prefetch={false} />
            }
            size="action"
          >
            My Patients
          </Button>
          <Button
            nativeButton={false}
            render={<Link href={doctorPrescriptionsPath} prefetch={false} />}
            size="action"
            variant="outline"
          >
            Prescriptions
          </Button>
        </QuickActions>
        <div className="grid gap-4 sm:grid-cols-2">
          <StatisticCard icon={Activity} label="Blood glucose monitoring" />
          <StatisticCard icon={Pill} label="Medication adherence monitoring" />
        </div>
      </DashboardSection>
      <DashboardTopics
        title="Patient care"
        topics={[{ title: "Medical notes and feedback", icon: ClipboardList }]}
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
