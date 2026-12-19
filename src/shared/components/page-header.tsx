import type { ReactNode } from "react";

export function PageHeader({
  title,
  description,
  metadata,
  primaryAction,
  secondaryActions,
  hideTitle = false,
}: {
  title: string;
  description?: string;
  metadata?: ReactNode;
  primaryAction?: ReactNode;
  secondaryActions?: ReactNode;
  /** The header bar already shows the page name; keep it for screen readers. */
  hideTitle?: boolean;
}) {
  if (
    hideTitle &&
    !description &&
    !metadata &&
    !primaryAction &&
    !secondaryActions
  )
    return <h1 className="sr-only">{title}</h1>;
  return (
    <div className="flex flex-col gap-4 pb-6 sm:flex-row sm:flex-wrap sm:items-start sm:justify-between">
      <div className="min-w-0 space-y-2 wrap-anywhere">
        <h1 className="text-balance text-dms-h1 tracking-tight">{title}</h1>
        {description && (
          <p className="max-w-2xl text-pretty text-dms-body text-muted-foreground">
            {description}
          </p>
        )}
        {metadata && (
          <div className="text-dms-secondary text-muted-foreground">
            {metadata}
          </div>
        )}
      </div>
      {(primaryAction || secondaryActions) && (
        <div className="flex min-w-0 flex-wrap items-center gap-2 sm:gap-3">
          {primaryAction}
          {secondaryActions}
        </div>
      )}
    </div>
  );
}
