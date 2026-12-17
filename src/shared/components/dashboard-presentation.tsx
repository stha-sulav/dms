import type { LucideIcon } from "lucide-react";
import { type ReactNode, useId } from "react";
import { EmptyState } from "@/shared/components/feedback-states";
import { ChartLoading, LoadingState } from "@/shared/components/loading-state";

export function DashboardSection({
  title,
  description,
  children,
}: {
  title: string;
  description?: string;
  children: ReactNode;
}) {
  const titleId = useId();
  return (
    <section aria-labelledby={titleId} className="min-w-0 space-y-3">
      <h2 className="text-dms-h2 tracking-tight" id={titleId}>
        {title}
      </h2>
      {description && (
        <p className="text-dms-secondary text-muted-foreground">
          {description}
        </p>
      )}
      {children}
    </section>
  );
}

export function StatisticCard({
  label,
  value,
  detail,
  emptyLabel = "Unavailable",
  icon: Icon,
}: {
  label: string;
  value?: number | string;
  detail?: ReactNode;
  emptyLabel?: string;
  icon: LucideIcon;
}) {
  return (
    <div className="min-h-32 space-y-3 rounded-xl border bg-card p-5 text-card-foreground shadow-sm">
      <div className="flex items-start gap-3">
        <span className="grid size-9 shrink-0 place-items-center rounded-lg bg-primary-soft text-primary-soft-foreground">
          <Icon aria-hidden="true" className="size-5" />
        </span>
        <h3 className="self-center text-dms-card-heading">{label}</h3>
      </div>
      {value === undefined ? (
        <p className="text-dms-secondary text-muted-foreground">{emptyLabel}</p>
      ) : (
        <p className="text-dms-metric tabular-nums sm:text-dms-metric-lg">
          {value}
        </p>
      )}
      {detail && (
        <p className="text-dms-secondary text-muted-foreground">{detail}</p>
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
      <ul className="grid gap-2 rounded-xl border bg-card p-3 text-card-foreground sm:grid-cols-2 sm:p-4">
        {topics.map(({ title, icon: Icon }) => (
          <li
            className="flex items-center gap-3 rounded-lg bg-background p-3 text-dms-label"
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
      <div className="min-w-0 rounded-xl border bg-card p-3 text-card-foreground sm:p-4">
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
