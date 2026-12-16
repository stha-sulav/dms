"use client";

import { useRouter } from "next/navigation";
import { useId, useRef, useState, useTransition } from "react";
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
import type {
  AccountAccessControl,
  AccountAccessResult,
} from "../admin-user-types";
import {
  submitAccountRestoration,
  submitAccountSuspension,
} from "../server/admin-user-actions";

const blockedMessages = {
  self: "You cannot change access to your own administrator account.",
  admin: "Administrator accounts are protected.",
  "role-issue":
    "Account access cannot be changed until the application role issue is resolved.",
  unavailable:
    "The current role or account state could not be verified. Refresh account details to try again.",
};
const failureMessages = {
  denied: "This account access change is no longer permitted.",
  "invalid-reference":
    "Open the account again from the directory to get a current link.",
  stale:
    "The account changed since you opened it. Review the refreshed details before trying again.",
  busy: "An administrator is already changing this account. Refresh its details before trying again.",
  unavailable:
    "Account access could not be checked or changed. Refresh the details and try again when available.",
  failed:
    "Cognito rejected the change. Review the account and contact the deployment owner if this continues.",
  unconfirmed:
    "The change could not be confirmed. Review the refreshed details before deciding whether to try again.",
};

type Eligible = Extract<AccountAccessControl, { status: "eligible" }>;
type Feedback = AccountAccessResult | { status: "connection-lost" };

function feedbackText(feedback: Feedback) {
  if (feedback.status === "connection-lost")
    return "The request outcome is unavailable. Refresh the account details before trying again.";
  if ("enabled" in feedback) {
    if (feedback.status === "no-op")
      return feedback.enabled === "suspended"
        ? "The account is already suspended."
        : "The account is already enabled.";
    return feedback.enabled === "suspended"
      ? "Account suspended."
      : "Account restored. The user can sign in again.";
  }
  return `${failureMessages[feedback.status]} Reference ${feedback.operationId}.`;
}

export async function submitConfirmedAccountAccess(
  confirmation: Eligible | null,
  inFlight: { current: boolean },
  submit: (confirmed: Eligible) => Promise<AccountAccessResult>,
): Promise<Feedback | undefined> {
  if (!confirmation || inFlight.current) return;
  inFlight.current = true;
  try {
    return await submit(confirmation);
  } catch {
    return { status: "connection-lost" };
  } finally {
    inFlight.current = false;
  }
}

export function AccountAccessFeedback({
  pending,
  feedback,
}: {
  pending?: boolean;
  feedback?: Feedback | null;
}) {
  if (pending)
    return (
      <output className="block text-dms-secondary">
        Checking account access…
      </output>
    );
  if (!feedback) return null;
  if (feedback.status === "success" || feedback.status === "no-op")
    return (
      <output className="block text-dms-secondary">
        {feedbackText(feedback)}
      </output>
    );
  return (
    <p className="text-dms-secondary" role="alert">
      {feedbackText(feedback)}
    </p>
  );
}

export function AccountAccessControls({
  control,
  reference,
}: {
  control: AccountAccessControl;
  reference: string;
}) {
  const heading = useId();
  const router = useRouter();
  const [confirmation, setConfirmation] = useState<Eligible | null>(null);
  const [feedback, setFeedback] = useState<Feedback | null>(null);
  const [pending, startTransition] = useTransition();
  const inFlight = useRef(false);
  const suspending = confirmation?.enabled === "enabled";

  function confirm() {
    startTransition(async () => {
      const result = await submitConfirmedAccountAccess(
        confirmation,
        inFlight,
        (confirmed) => {
          const submit =
            confirmed.enabled === "enabled"
              ? submitAccountSuspension
              : submitAccountRestoration;
          return submit({ reference, expectedState: confirmed.expectedState });
        },
      );
      if (result) {
        setFeedback(result);
        setConfirmation(null);
      }
    });
  }

  const needsRefresh =
    feedback &&
    feedback.status !== "success" &&
    feedback.status !== "no-op" &&
    feedback.status !== "invalid-reference";

  return (
    <section
      aria-labelledby={heading}
      className="mt-4 space-y-3 rounded-xl border bg-card p-4 text-card-foreground sm:p-6"
    >
      <h2 className="text-dms-card-heading" id={heading}>
        Account access
      </h2>
      <AlertDialog
        open={confirmation !== null}
        onOpenChange={(open) => {
          if (!inFlight.current) {
            if (open) setFeedback(null);
            setConfirmation(
              open && control.status === "eligible" ? control : null,
            );
          }
        }}
      >
        {control.status === "eligible" ? (
          <AlertDialogTrigger
            render={
              <Button
                disabled={pending}
                size="action"
                variant={
                  control.enabled === "enabled" ? "destructive" : "outline"
                }
              />
            }
          >
            {control.enabled === "enabled"
              ? "Suspend account"
              : "Restore account"}
          </AlertDialogTrigger>
        ) : (
          <p className="text-dms-secondary text-muted-foreground">
            {blockedMessages[control.status]}
          </p>
        )}
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {suspending ? "Suspend this account?" : "Restore this account?"}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {suspending
                ? "The user will lose account access. Existing application records and health information will be preserved."
                : "The user will be allowed to sign in again, subject to normal authentication requirements."}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AccountAccessFeedback pending={pending} />
          <AlertDialogFooter>
            <AlertDialogCancel disabled={pending}>Cancel</AlertDialogCancel>
            <AlertDialogAction
              disabled={pending}
              onClick={confirm}
              type="button"
              variant={suspending ? "destructive" : "default"}
            >
              {suspending ? "Confirm suspension" : "Confirm restoration"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
      <AccountAccessFeedback feedback={feedback} />
      {(needsRefresh || control.status === "unavailable") && (
        <Button
          disabled={pending}
          onClick={() => startTransition(() => router.refresh())}
          size="action"
          type="button"
          variant="outline"
        >
          Refresh account details
        </Button>
      )}
    </section>
  );
}
