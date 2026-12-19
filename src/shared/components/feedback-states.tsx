import {
  CircleAlert,
  ClipboardList,
  type LucideIcon,
  SearchX,
  Shield,
  SquareDashed,
} from "lucide-react";
import type { ReactNode } from "react";
import { Button } from "@/shared/components/ui/button";
import { cn } from "@/shared/lib/utils";

const emptyIcons = {
  records: ClipboardList,
  search: SearchX,
  access: Shield,
  unavailable: SquareDashed,
} satisfies Record<string, LucideIcon>;

type StateContent = {
  title: string;
  description: string;
  heading?: "h1" | "h2" | "h3";
};

function StateMessage({
  title,
  description,
  heading: Heading = "h2",
  icon: Icon,
  actions,
  isError,
}: StateContent & {
  icon: LucideIcon;
  actions?: ReactNode;
  isError?: boolean;
}) {
  return (
    <div
      className={cn(
        "space-y-4 rounded-2xl border bg-card px-5 py-10 text-center text-card-foreground sm:px-8",
        !isError && "border-dashed",
      )}
      data-slot="state-message"
    >
      <span
        className={cn(
          "mx-auto grid size-12 place-items-center rounded-2xl",
          isError
            ? "bg-destructive-soft text-destructive"
            : "bg-primary-soft text-primary-soft-foreground",
        )}
      >
        <Icon aria-hidden="true" className="size-6" />
      </span>
      <div className="space-y-1.5" role={isError ? "alert" : undefined}>
        <Heading className="wrap-anywhere text-dms-card-heading">
          {title}
        </Heading>
        <p className="mx-auto max-w-md text-pretty wrap-anywhere text-dms-secondary text-muted-foreground">
          {description}
        </p>
      </div>
      {actions && (
        <div className="flex flex-wrap justify-center gap-3 pt-1">
          {actions}
        </div>
      )}
    </div>
  );
}

export function EmptyState({
  kind = "records",
  icon,
  primaryAction,
  secondaryAction,
  ...content
}: StateContent & {
  kind?: keyof typeof emptyIcons;
  icon?: LucideIcon;
  primaryAction?: ReactNode;
  secondaryAction?: ReactNode;
}) {
  return (
    <StateMessage
      {...content}
      actions={
        primaryAction || secondaryAction ? (
          <>
            {primaryAction}
            {secondaryAction}
          </>
        ) : undefined
      }
      icon={icon ?? emptyIcons[kind]}
    />
  );
}

export function ErrorState({
  retry,
  navigation,
  ...content
}: StateContent & {
  retry?: () => void;
  navigation?: ReactNode;
}) {
  return (
    <StateMessage
      {...content}
      actions={
        retry || navigation ? (
          <>
            {retry && (
              <Button onClick={retry} size="action" type="button">
                Try again
              </Button>
            )}
            {navigation}
          </>
        ) : undefined
      }
      icon={CircleAlert}
      isError
    />
  );
}
