import type { submitAssignmentCreation } from "../server/assignment-actions";
import { AssignmentLink } from "./assignment-display";

export type AssignmentFeedback =
  | Awaited<ReturnType<typeof submitAssignmentCreation>>
  | { status: "connection-lost" };

export function AssignmentActionFeedback({
  result,
  successMessage,
}: {
  result: AssignmentFeedback | null;
  successMessage: string;
}) {
  if (!result) return null;
  if (result.status === "success")
    return <output className="block text-sm">{successMessage}</output>;
  if (result.status === "already-revoked")
    return (
      <output className="block text-sm">
        This assignment was already revoked.
      </output>
    );

  const messages = {
    unauthenticated: "Sign in again to continue.",
    renewable: "Reload the page to renew your session.",
    forbidden: "This care assignment operation was denied.",
    unavailable:
      "The operation could not be completed. Try again when the service is available.",
    unconfirmed:
      "The outcome could not be confirmed. Review the current assignments before trying again.",
    "connection-lost":
      "The response was lost. Review the current assignments before trying again.",
    "invalid-input": "Check the assignment selection and try again.",
    "invalid-selection":
      "Your selection expired or changed. Search for both accounts and select them again.",
    "not-found": "This assignment is unavailable. Return to the directory.",
    conflict: "A pending or active assignment already exists for this pair.",
    stale:
      "The assignment changed. Review the refreshed status and confirm any new action.",
    unclassified: "Activation requires an approved care scope.",
    "self-assignment":
      "Choose a different professional. An account cannot be assigned to itself.",
    ineligible: "One of the selected accounts is no longer eligible.",
    "missing-account":
      "One of the selected accounts or application profiles is missing.",
    "ambiguous-account":
      "One of the selected accounts could not be verified uniquely.",
  };
  const operationId = "operationId" in result ? result.operationId : undefined;
  return (
    <div className="space-y-2">
      <p className="text-dms-secondary" role="alert">
        {messages[result.status]} {operationId && <>Reference {operationId}.</>}
      </p>
      {result.status === "conflict" && result.assignmentId && (
        <AssignmentLink href={`/admin/assignments/${result.assignmentId}`}>
          View current assignment
        </AssignmentLink>
      )}
    </div>
  );
}
