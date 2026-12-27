"use client";

import { FileTextIcon } from "lucide-react";
import Link from "next/link";
import { useRef, useState, useTransition } from "react";
import { myReportsPath } from "@/features/reports/report-path";
import { Button } from "@/shared/components/ui/button";
import type { GlucoseReportState } from "../server/glucose-report";

const utcDateTime = new Intl.DateTimeFormat("en", {
  dateStyle: "medium",
  timeStyle: "medium",
  timeZone: "UTC",
});

function reportMessage(result: GlucoseReportState) {
  switch (result.status) {
    case "processing":
      return "Report requested. Your seven-day glucose report is processing.";
    case "ready":
      return "Your seven-day glucose report is ready.";
    case "dry-run":
      return `Dry run complete. The reporting period runs from ${utcDateTime.format(new Date(result.rangeStart))} UTC up to ${utcDateTime.format(new Date(result.rangeEnd))} UTC (exclusive). No report was queued.`;
    default:
      return result.message;
  }
}

export function GlucoseReportButton({
  generateReportAction,
}: {
  generateReportAction: (reportId: string) => Promise<GlucoseReportState>;
}) {
  const [result, setResult] = useState<GlucoseReportState>();
  const [pending, startTransition] = useTransition();
  const running = useRef(false);
  const unconfirmed = useRef<{
    id: string;
    action: typeof generateReportAction;
  }>(undefined);
  const hasError =
    result?.status === "error" ||
    result?.status === "unknown" ||
    result?.status === "failed";

  function submit() {
    if (running.current || pending) return;
    const retry = unconfirmed.current;
    const submission = retry ?? {
      id: crypto.randomUUID(),
      action: generateReportAction,
    };
    unconfirmed.current = submission;
    running.current = true;
    startTransition(async () => {
      try {
        const outcome = await submission.action(submission.id);
        if (retry && outcome.status === "error") {
          setResult({ status: "unknown", message: outcome.message });
          return;
        }
        if (outcome.status !== "unknown") unconfirmed.current = undefined;
        setResult(outcome);
      } catch {
        setResult({
          status: "unknown",
          message:
            "We couldn't confirm the request. Retry to check the same report.",
        });
      } finally {
        running.current = false;
      }
    });
  }

  return (
    <div className="sm:text-right">
      <Button
        disabled={pending}
        onClick={(event) => {
          if (event.detail <= 1) submit();
        }}
        type="button"
        variant="outline"
      >
        <FileTextIcon aria-hidden="true" />
        {pending
          ? "Requesting report…"
          : result?.status === "unknown"
            ? "Retry report request"
            : "Generate Report"}
      </Button>
      <output
        className={`block max-w-sm text-dms-secondary ${pending || result ? "mt-2" : ""} ${hasError ? "text-destructive" : "text-muted-foreground"}`}
      >
        {pending
          ? "Requesting your seven-day glucose report."
          : result && reportMessage(result)}
      </output>
      {!pending &&
        (result?.status === "processing" || result?.status === "ready") && (
          <Link
            className="mt-2 inline-block text-dms-secondary underline"
            href={{
              pathname: myReportsPath,
              query: { report: result.reportId },
            }}
            prefetch={false}
          >
            Find this report in My Reports
          </Link>
        )}
    </div>
  );
}
