"use client";

import { useRouter } from "next/navigation";
import { useRef, useState, useTransition } from "react";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/shared/components/ui/alert-dialog";
import { Button } from "@/shared/components/ui/button";
import type { AssignmentSummary } from "../admin-assignment-types";
import {
  submitAssignmentActivation,
  submitAssignmentRevocation,
} from "../server/assignment-actions";
import {
  AssignmentActionFeedback,
  type AssignmentFeedback,
} from "./assignment-action-feedback";

const activation = {
  kind: "activate",
  expectedStatus: "PENDING",
  label: "Activate assignment",
  confirmation: "Confirm activation",
  description:
    "Activating this assignment enables the professional to access patient information permitted by their role and approved care scope. Patient consent is a separate requirement. Confirm that you have appropriate external authorization before continuing.",
} as const;

const revocationDescription =
  "This removes the relationship’s access grant and preserves clinical records and assignment history. This action is final. Future care requires a new assignment. Previously delivered data cannot be recalled.";

export function assignmentLifecycleActions({
  status,
  careScope,
}: Pick<AssignmentSummary, "status" | "careScope">) {
  if (status === "REVOKED") return [];
  const withdrawing = {
    kind: "revoke",
    expectedStatus: status,
    label: status === "PENDING" ? "Cancel assignment" : "Revoke assignment",
    confirmation:
      status === "PENDING" ? "Confirm cancellation" : "Confirm revocation",
    description: revocationDescription,
  } as const;
  return status === "PENDING" && careScope !== null
    ? [activation, withdrawing]
    : [withdrawing];
}

type LifecycleAction = ReturnType<typeof assignmentLifecycleActions>[number];

export function AssignmentLifecycleControls({
  assignment,
}: {
  assignment: AssignmentSummary;
}) {
  const router = useRouter();
  const [dialog, setDialog] = useState<LifecycleAction | null>(null);
  const [feedback, setFeedback] = useState<{
    result: AssignmentFeedback;
    action: LifecycleAction;
  } | null>(null);
  const [pending, startTransition] = useTransition();
  const running = useRef(false);
  const needsReview =
    feedback?.result.status === "unconfirmed" ||
    feedback?.result.status === "connection-lost";
  const waitingForState =
    feedback?.action.expectedStatus === assignment.status &&
    (feedback.result.status === "stale" ||
      feedback.result.status === "success" ||
      feedback.result.status === "already-revoked");

  function confirm(action: LifecycleAction) {
    if (running.current || needsReview || waitingForState) return;
    running.current = true;
    startTransition(async () => {
      try {
        const input = {
          assignmentId: assignment.id,
          expectedStatus: action.expectedStatus,
        };
        const result = await (action.kind === "activate"
          ? submitAssignmentActivation(input)
          : submitAssignmentRevocation(input));
        setFeedback({ result, action });
        if (result.status === "stale") router.refresh();
      } catch {
        setFeedback({ result: { status: "connection-lost" }, action });
      } finally {
        running.current = false;
        setDialog(null);
      }
    });
  }

  const successMessage =
    feedback?.action.kind === "activate"
      ? "Assignment activated."
      : feedback?.action.expectedStatus === "PENDING"
        ? "Pending assignment cancelled."
        : "Assignment revoked.";

  return (
    <section aria-label="Assignment actions" className="space-y-4">
      {assignment.status === "REVOKED" && (
        <p className="text-dms-secondary text-muted-foreground">
          This relationship is retained in assignment history.
        </p>
      )}
      <div className="flex flex-wrap gap-3">
        {assignmentLifecycleActions(assignment).map((action) => (
          <AlertDialog
            key={action.kind}
            open={dialog?.kind === action.kind}
            onOpenChange={(open) => {
              if (!running.current) setDialog(open ? action : null);
            }}
          >
            <AlertDialogTrigger
              render={
                <Button
                  type="button"
                  size="action"
                  variant={
                    action.kind === "activate" ? "default" : "destructive"
                  }
                  disabled={pending || needsReview || waitingForState}
                />
              }
            >
              {action.label}
            </AlertDialogTrigger>
            <AlertDialogContent>
              <AlertDialogHeader>
                <AlertDialogTitle>{action.label}?</AlertDialogTitle>
                <AlertDialogDescription>
                  {dialog?.description ?? action.description}
                </AlertDialogDescription>
              </AlertDialogHeader>
              {pending && (
                <output className="text-dms-secondary">
                  Saving assignment change…
                </output>
              )}
              <AlertDialogFooter>
                <AlertDialogCancel disabled={pending}>
                  Go back
                </AlertDialogCancel>
                <AlertDialogAction
                  type="button"
                  disabled={pending}
                  variant={
                    action.kind === "activate" ? "default" : "destructive"
                  }
                  onClick={() => {
                    if (dialog) confirm(dialog);
                  }}
                >
                  {action.confirmation}
                </AlertDialogAction>
              </AlertDialogFooter>
            </AlertDialogContent>
          </AlertDialog>
        ))}
      </div>
      <AssignmentActionFeedback
        result={feedback?.result ?? null}
        successMessage={successMessage}
      />
      {(needsReview || waitingForState) && (
        <Button
          type="button"
          size="action"
          variant="outline"
          onClick={() => window.location.reload()}
        >
          Reload assignment details
        </Button>
      )}
    </section>
  );
}
