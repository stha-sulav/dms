import type { Prescription } from "@/db/schema/prescriptions";
import { Badge } from "@/shared/components/ui/badge";
import type { PrescriptionDetails } from "../server/prescription-repository";

export const prescriptionStatusLabels = {
  ACTIVE: "Active",
  COMPLETED: "Completed",
  CANCELLED: "Cancelled",
} satisfies Record<Prescription["status"], string>;

export function PrescriptionSummary({
  prescription,
  prescriber,
}: {
  prescription: PrescriptionDetails;
  prescriber?: string;
}) {
  const {
    medicationName,
    status,
    dosage,
    frequency,
    startDate,
    endDate,
    instructions,
  } = prescription;
  return (
    <>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <h3 className="min-w-0 wrap-anywhere text-dms-card-heading">
          {medicationName}
        </h3>
        <Badge variant="outline">{prescriptionStatusLabels[status]}</Badge>
      </div>
      <dl className="grid gap-3 text-sm sm:grid-cols-2">
        <div>
          <dt className="text-muted-foreground">Dose</dt>
          <dd className="wrap-anywhere">{dosage}</dd>
        </div>
        <div>
          <dt className="text-muted-foreground">Frequency</dt>
          <dd className="wrap-anywhere">{frequency}</dd>
        </div>
        <div>
          <dt className="text-muted-foreground">Start date</dt>
          <dd>
            <time dateTime={startDate}>{startDate}</time>
          </dd>
        </div>
        <div>
          <dt className="text-muted-foreground">End date</dt>
          <dd>
            {endDate ? (
              <time dateTime={endDate}>{endDate}</time>
            ) : (
              "No end date recorded"
            )}
          </dd>
        </div>
        {prescriber && (
          <div>
            <dt className="text-muted-foreground">Prescriber</dt>
            <dd className="wrap-anywhere">{prescriber}</dd>
          </div>
        )}
        <div className="sm:col-span-2">
          <dt className="text-muted-foreground">Instructions</dt>
          <dd className="wrap-anywhere whitespace-pre-wrap">
            {instructions ?? "No additional instructions"}
          </dd>
        </div>
      </dl>
    </>
  );
}
