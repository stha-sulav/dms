import { ClinicianOverview } from "./clinician-overview";
import type { readClinicianDashboard } from "./server/clinician-dashboard";

export function NutritionistOverview({
  data,
}: {
  data: Awaited<ReturnType<typeof readClinicianDashboard>>;
}) {
  return <ClinicianOverview clinicianRole="NUTRITIONIST" data={data} />;
}
