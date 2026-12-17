import { ClinicianOverview } from "./clinician-overview";
import type { readClinicianDashboard } from "./server/clinician-dashboard";

export function DoctorOverview({
  data,
}: {
  data: Awaited<ReturnType<typeof readClinicianDashboard>>;
}) {
  return <ClinicianOverview clinicianRole="DOCTOR" data={data} />;
}
