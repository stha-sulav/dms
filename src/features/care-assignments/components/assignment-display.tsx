import Link from "next/link";
import type { ReactNode } from "react";
import { Badge } from "@/shared/components/ui/badge";
import { Button } from "@/shared/components/ui/button";
import type {
  AssignmentReadFailure,
  ProfessionalRole,
} from "../admin-assignment-types";
import type { AssignmentStatus, CareScope } from "../assignment-types";

export const statusLabels = {
  PENDING: "Pending",
  ACTIVE: "Active",
  REVOKED: "Revoked",
} as const;
const scopeLabels = { MEDICAL: "Medical", NUTRITION: "Nutrition" } as const;
export const professionalLabels: Record<ProfessionalRole, string> = {
  DOCTOR: "Doctor",
  NUTRITIONIST: "Nutritionist",
};
export const selectStyle =
  "min-h-9 w-full rounded-lg border border-input bg-background px-2 text-sm focus-visible:ring-3 focus-visible:ring-ring/50";

export function scopeLabel(scope: CareScope | null) {
  return scope === null ? "Unclassified" : scopeLabels[scope];
}

export function RelationshipStatus({ status }: { status: AssignmentStatus }) {
  return (
    <Badge variant={status === "ACTIVE" ? "default" : "outline"}>
      {statusLabels[status]}
    </Badge>
  );
}

const dateFormat = new Intl.DateTimeFormat("en", {
  dateStyle: "medium",
  timeStyle: "short",
  timeZone: "UTC",
});

export function AssignmentDate({ value }: { value: string | null }) {
  return value ? (
    <time dateTime={value}>{dateFormat.format(new Date(value))}</time>
  ) : (
    <span>None</span>
  );
}

export function AssignmentLink({
  href,
  children,
  primary = false,
}: {
  href: `/admin/assignments${string}`;
  children: ReactNode;
  primary?: boolean;
}) {
  return (
    <Button
      nativeButton={false}
      render={<Link href={href} prefetch={false} />}
      size="action"
      variant={primary ? "default" : "outline"}
    >
      {children}
    </Button>
  );
}

export function readFailureMessage(failure: AssignmentReadFailure) {
  const message = {
    "invalid-input": "Check the search fields and try again.",
    "invalid-cursor":
      "The page link expired or no longer matches. Start a new search.",
    forbidden: "Care assignment access was denied.",
    unauthenticated: "Sign in again to continue.",
    renewable: "Reload this page to renew your session.",
    unavailable:
      "The request could not be completed. Try again when the service is available.",
  }[failure.status];
  return failure.operationId
    ? `${message} Reference ${failure.operationId}.`
    : message;
}
