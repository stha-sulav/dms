import type { LucideIcon } from "lucide-react";
import { type ReactNode, useId } from "react";
import { EmptyState } from "@/shared/components/feedback-states";
import { ChartLoading, LoadingState } from "@/shared/components/loading-state";
import { cn } from "@/shared/lib/utils";

export function DashboardSection({
  title,
  description,
  action,
  children,
}: {
  title: string;
  description?: string;
  action?: ReactNode;
  children: ReactNode;
}) {
  const titleId = useId();
  return (
    <section aria-labelledby={titleId} className="min-w-0 space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-x-4 gap-y-2">
        <div className="min-w-0 space-y-1">
          <h2 className="text-dms-h2 tracking-tight" id={titleId}>
            {title}
          </h2>
          {description && (
            <p className="text-dms-secondary text-muted-foreground">
              {description}
            </p>
          )}
        </div>
        {action}
      </div>
      {children}
    </section>
  );
}

const STATISTIC_TONES = {
  primary: "bg-primary-soft text-primary-soft-foreground",
  amber: "bg-tint-amber text-tint-amber-foreground",
  sky: "bg-tint-sky text-tint-sky-foreground",
} as const;

export function StatisticCard({
  label,
  value,
  detail,
  emptyLabel = "Unavailable",
  icon: Icon,
  tone = "primary",
  className,
}: {
  label: string;
  value?: number | string;
  detail?: ReactNode;
  emptyLabel?: string;
  icon: LucideIcon;
  tone?: keyof typeof STATISTIC_TONES;
  className?: string;
}) {
  return (
    <div
      className={cn(
        "flex h-full flex-col gap-1 rounded-xl border bg-card p-5 text-card-foreground shadow-card",
        className,
      )}
    >
      <div className="flex flex-col items-start gap-3">
        <span
          className={cn(
            "grid size-10 shrink-0 place-items-center rounded-full",
            STATISTIC_TONES[tone],
          )}
        >
          <Icon aria-hidden="true" className="size-5" />
        </span>
        <h3 className="font-medium text-muted-foreground text-sm">{label}</h3>
      </div>
      {value === undefined ? (
        <p className="text-muted-foreground text-sm">{emptyLabel}</p>
      ) : (
        <p className="font-bold font-heading text-3xl tracking-tight tabular-nums">
          {value}
        </p>
      )}
      {detail && (
        <p className="text-pretty text-[13px] text-muted-foreground leading-5">
          {detail}
        </p>
      )}
    </div>
  );
}

export function DashboardTopics({
  title,
  topics,
  actions,
}: {
  title: string;
  topics: readonly { title: string; icon: LucideIcon }[];
  actions?: ReactNode;
}) {
  return (
    <DashboardSection
      description={actions ? undefined : "These modules are not available yet."}
      title={title}
    >
      {actions}
      {actions && (
        <p className="text-dms-secondary text-muted-foreground">
          More care and education modules are planned.
        </p>
      )}
      <ul className="grid gap-2 rounded-2xl border bg-card p-3 text-card-foreground shadow-card sm:grid-cols-2 sm:p-4">
        {topics.map(({ title, icon: Icon }) => (
          <li
            className="flex items-center gap-3 rounded-xl bg-muted/60 p-3 text-dms-label"
            key={title}
          >
            <Icon aria-hidden="true" className="size-5 shrink-0 text-primary" />
            {title}
          </li>
        ))}
      </ul>
    </DashboardSection>
  );
}

export function ChartContainer({
  title,
  description,
  unavailableDescription,
  isLoading,
  children,
}: {
  title: string;
  description?: string;
  unavailableDescription: string;
  isLoading?: boolean;
  children?: ReactNode;
}) {
  return (
    <DashboardSection description={description} title={title}>
      <div className="min-w-0 rounded-2xl border bg-card p-3 text-card-foreground shadow-card sm:p-5">
        {isLoading ? (
          <LoadingState label={`Loading ${title.toLowerCase()}…`}>
            <ChartLoading />
          </LoadingState>
        ) : (
          (children ?? (
            <EmptyState
              description={unavailableDescription}
              heading="h3"
              kind="unavailable"
              title="Trends unavailable"
            />
          ))
        )}
      </div>
    </DashboardSection>
  );
}

export function QuickActions({
  label,
  children,
}: {
  label: string;
  children: ReactNode;
}) {
  return (
    <nav aria-label={label} className="flex flex-wrap items-center gap-3">
      {children}
    </nav>
  );
}
