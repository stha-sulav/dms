import type { ReactNode } from "react";
import { Skeleton } from "@/shared/components/ui/skeleton";

export function LoadingState({
  label,
  children,
}: {
  label: string;
  children: ReactNode;
}) {
  return (
    <div>
      <output className="sr-only">{label}</output>
      <div aria-hidden="true">{children}</div>
    </div>
  );
}

export function CardLoading() {
  return (
    <div className="min-h-32 space-y-4 rounded-xl border bg-card p-5">
      <Skeleton className="h-5 w-2/3 max-w-48" />
      <Skeleton className="h-8 w-1/2 max-w-32" />
    </div>
  );
}

export function ChartLoading() {
  return <Skeleton className="h-48 w-full" />;
}

export function FormLoading({ label = "Loading form…" }: { label?: string }) {
  return (
    <LoadingState label={label}>
      <div className="space-y-5">
        {[1, 2, 3].map((field) => (
          <div className="space-y-2" key={field}>
            <Skeleton className="h-4 w-24" />
            <Skeleton className="h-11 w-full" />
          </div>
        ))}
        <Skeleton className="h-11 w-28" />
      </div>
    </LoadingState>
  );
}

export function TableLoading() {
  return (
    <LoadingState label="Loading table…">
      <div className="space-y-2 p-3">
        <Skeleton className="h-9 w-2/3" />
        {[1, 2, 3].map((row) => (
          <Skeleton className="h-10 w-full" key={row} />
        ))}
      </div>
    </LoadingState>
  );
}

export function PageLoading({
  label = "Loading page…",
  children,
}: {
  label?: string;
  children: ReactNode;
}) {
  return (
    <LoadingState label={label}>
      <div className="space-y-6">
        <div className="space-y-2">
          <Skeleton className="h-9 w-2/3 max-w-72" />
          <Skeleton className="h-6 w-5/6 max-w-96" />
        </div>
        {children}
      </div>
    </LoadingState>
  );
}

export function DashboardLoading() {
  return (
    <PageLoading label="Loading workspace…">
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
        <CardLoading />
        <CardLoading />
        <CardLoading />
      </div>
      <ChartLoading />
    </PageLoading>
  );
}
