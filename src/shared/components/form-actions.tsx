"use client";

import type { ReactNode } from "react";
import { useFormStatus } from "react-dom";
import { Button } from "@/shared/components/ui/button";

export function FormActions({
  submitLabel,
  pendingLabel = "Submitting…",
  cancel,
  isPending = false,
  disabled = false,
}: {
  submitLabel: string;
  pendingLabel?: string;
  cancel?: ReactNode;
  isPending?: boolean;
  disabled?: boolean;
}) {
  const { pending } = useFormStatus();
  const submitting = pending || isPending;

  return (
    <div className="flex flex-wrap items-center gap-3">
      <Button
        className="min-h-11"
        disabled={disabled || submitting}
        type="submit"
      >
        {submitting ? pendingLabel : submitLabel}
      </Button>
      {cancel}
      <output className="sr-only">{submitting ? pendingLabel : ""}</output>
    </div>
  );
}
