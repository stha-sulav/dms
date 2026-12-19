import type { ReactNode } from "react";
import { cn } from "@/shared/lib/utils";

type ApplicationShellProps = {
  children: ReactNode;
  header?: ReactNode;
  sidebar?: ReactNode;
  bottomNavigation?: ReactNode;
};

export function ApplicationShell({
  children,
  header,
  sidebar,
  bottomNavigation,
}: ApplicationShellProps) {
  return (
    <div className="relative flex min-w-0 flex-1 flex-col bg-background text-foreground lg:flex-row">
      <a
        className="absolute start-4 top-0 z-50 -translate-y-full rounded-md bg-primary px-4 py-3 font-medium text-primary-foreground focus:top-4 focus:translate-y-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
        href="#main-content"
      >
        Skip to main content
      </a>
      {sidebar && <div className="min-w-0 shrink-0">{sidebar}</div>}
      <div className="min-w-0 flex-1">
        {header && (
          <header className="sticky top-0 z-30 border-b bg-card/90 text-card-foreground backdrop-blur-md supports-backdrop-filter:bg-card/80">
            {header}
          </header>
        )}
        <div
          className={cn(
            "px-4 py-6 sm:px-8 sm:py-8 lg:px-10",
            bottomNavigation && "dms-patient-content",
          )}
        >
          <main
            className="mx-auto w-full max-w-6xl wrap-anywhere rounded-2xl focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
            id="main-content"
            tabIndex={-1}
          >
            {children}
          </main>
        </div>
      </div>
      {bottomNavigation}
    </div>
  );
}
