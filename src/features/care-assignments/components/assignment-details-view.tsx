import type { ReactNode } from "react";
import type { AssignmentSummary } from "../admin-assignment-types";
import {
  AssignmentDate,
  RelationshipStatus,
  scopeLabel,
} from "./assignment-display";
import { AssignmentLifecycleControls } from "./assignment-lifecycle-controls";

export function AssignmentDetailsView({
  assignment,
}: {
  assignment: AssignmentSummary;
}) {
  const fields: [string, ReactNode][] = [
    ["Patient", assignment.patientName],
    ["Professional", assignment.providerName],
    ["Approved care scope", scopeLabel(assignment.careScope)],
    [
      "Relationship status",
      <RelationshipStatus key="status" status={assignment.status} />,
    ],
    [
      "Created (UTC)",
      <AssignmentDate key="created" value={assignment.assignedAt} />,
    ],
  ];
  if (assignment.revokedAt)
    fields.push([
      "Revoked (UTC)",
      <AssignmentDate key="revoked" value={assignment.revokedAt} />,
    ]);
  return (
    <div className="space-y-5">
      <dl className="grid min-w-0 gap-x-6 gap-y-4 rounded-xl border bg-card p-4 text-card-foreground sm:grid-cols-2 sm:p-6">
        {fields.map(([label, value]) => (
          <div key={label} className="min-w-0 space-y-1">
            <dt className="text-dms-label">{label}</dt>
            <dd className="wrap-anywhere text-dms-body">{value}</dd>
          </div>
        ))}
      </dl>
      {assignment.careScope === null && assignment.status === "ACTIVE" && (
        <p className="text-dms-secondary">
          Active relationship. Professional access is blocked until an approved
          care scope is established.
        </p>
      )}
      {assignment.careScope === null && assignment.status === "PENDING" && (
        <p className="text-dms-secondary">
          Activation requires an approved care scope. You can cancel this
          assignment and create a replacement.
        </p>
      )}
      {assignment.careScope !== null && assignment.status === "ACTIVE" && (
        <p className="text-dms-secondary text-muted-foreground">
          Professional access also requires current account eligibility and
          permission for the requested operation.
        </p>
      )}
      <AssignmentLifecycleControls assignment={assignment} />
    </div>
  );
}
