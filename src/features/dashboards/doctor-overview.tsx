import { NotebookPen, Pill } from "lucide-react";
import Link from "next/link";
import { doctorMedicalNotesPath } from "@/features/medical-notes/medical-note-paths";
import { doctorPrescriptionsPath } from "@/features/prescriptions/prescription-paths";
import { ClinicianOverview } from "./clinician-overview";
import type { readClinicianDashboard } from "./server/clinician-dashboard";

export function DoctorOverview({
  data,
}: {
  data: Awaited<ReturnType<typeof readClinicianDashboard>>;
}) {
  return <ClinicianOverview clinicianRole="DOCTOR" data={data} />;
}

/** Greeting shortcuts; both open the patient picker on the existing pages. */
export function DoctorBannerActions() {
  return (
    <>
      <Link
        className="inline-flex min-h-11 items-center gap-2 rounded-lg bg-primary px-4 font-semibold text-primary-foreground text-sm shadow-card transition-colors duration-150 ease-out hover:bg-primary-hover"
        href={doctorPrescriptionsPath}
        prefetch={false}
      >
        <Pill aria-hidden="true" className="size-[18px]" />
        Issue prescription
      </Link>
      <Link
        className="inline-flex min-h-11 items-center gap-2 rounded-lg border border-primary bg-card px-4 font-semibold text-foreground text-sm shadow-card transition-colors duration-150 ease-out hover:bg-primary-soft"
        href={doctorMedicalNotesPath}
        prefetch={false}
      >
        <NotebookPen aria-hidden="true" className="size-[18px]" />
        Add medical note
      </Link>
    </>
  );
}
