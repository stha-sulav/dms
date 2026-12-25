"use client";

import { FileTextIcon } from "lucide-react";
import { useRef, useState, useTransition } from "react";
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
  generateReportAction: () => Promise<GlucoseReportState>;
}) {
  const [result, setResult] = useState<GlucoseReportState>();
  const [pending, startTransition] = useTransition();
  const running = useRef(false);
  const submittedAction = useRef<typeof generateReportAction>(undefined);
  const canSubmit =
    !result || result.status === "error" || result.status === "unknown";
  const hasError =
    result?.status === "error" ||
    result?.status === "unknown" ||
    result?.status === "failed";

  function submit() {
    if (running.current || !canSubmit) return;
    // Keep the same bound UTC day even if navigation updated the page props.
    const action = submittedAction.current ?? generateReportAction;
    submittedAction.current = action;
    running.current = true;
    startTransition(async () => {
      try {
        setResult(await action());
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
        disabled={pending || !canSubmit}
        onClick={submit}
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
    </div>
  );
}
