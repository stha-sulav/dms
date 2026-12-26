"use client";

import { useActionState } from "react";
import type { ReportEmailStatus } from "@/features/reports/server/report-email-preferences";
import { Button } from "@/shared/components/ui/button";

const statusText: Record<ReportEmailStatus, string> = {
  disabled: "Report-ready emails are off.",
  pending:
    "Check your verified email for an SNS confirmation message. Confirm the subscription, then check its status here.",
  active: "Your verified email is subscribed to report-ready notifications.",
  "needs-consent":
    "Verify your current email address and enable notifications to start a new subscription.",
  blocked:
    "This subscription could not be verified. Report-ready emails are paused.",
  retry:
    "Your preference changed while this request was running. Check the current status and try again.",
  unavailable: "We couldn't check or update your email preference. Try again.",
};

export function ReportEmailPreferences({
  initialStatus,
  saveAction,
}: {
  initialStatus: ReportEmailStatus;
  saveAction: (
    state: ReportEmailStatus,
    formData: FormData,
  ) => Promise<ReportEmailStatus>;
}) {
  const [status, submit, pending] = useActionState(saveAction, initialStatus);
  return (
    <section
      aria-labelledby="report-email-heading"
      className="rounded-2xl border bg-card p-5 text-card-foreground shadow-card sm:p-6"
    >
      <h2 className="text-dms-h3" id="report-email-heading">
        Report-ready emails
      </h2>
      <p className="mt-2 text-sm text-muted-foreground" aria-live="polite">
        {statusText[status]}
      </p>
      {(status === "disabled" || status === "needs-consent") && (
        <p className="mt-2 text-sm text-muted-foreground">
          Enabling emails requests a confirmation message at your verified email
          address.
        </p>
      )}
      <form action={submit} className="mt-4 flex flex-wrap gap-2">
        {(status === "disabled" ||
          status === "needs-consent" ||
          status === "pending") && (
          <Button
            type="submit"
            name="preference"
            value="enable"
            disabled={pending}
          >
            {status === "pending"
              ? "Resume email setup"
              : "Enable report-ready emails"}
          </Button>
        )}
        {status !== "disabled" && (
          <>
            <Button
              type="submit"
              variant="outline"
              name="preference"
              value="status"
              disabled={pending}
            >
              Check status
            </Button>
            <Button
              type="submit"
              variant="outline"
              name="preference"
              value="disable"
              disabled={pending}
            >
              Disable emails
            </Button>
          </>
        )}
      </form>
    </section>
  );
}
