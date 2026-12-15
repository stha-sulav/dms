import { HeartPulse } from "lucide-react";
import { type ReactNode, Suspense } from "react";

export default function DashboardLayout({ children }: { children: ReactNode }) {
  return (
    <main className="flex flex-1 flex-col bg-muted/50 px-4 py-8 sm:px-8 sm:py-12">
      <div className="mx-auto w-full max-w-4xl">
        <header className="mb-6 flex items-center gap-3">
          <span className="grid size-9 shrink-0 place-items-center rounded-lg bg-teal-100 text-teal-800 dark:bg-teal-950 dark:text-teal-200">
            <HeartPulse aria-hidden="true" className="size-5" />
          </span>
          <span className="text-sm font-semibold sm:text-base">
            Diabetes Management System
          </span>
        </header>
        <Suspense
          fallback={
            <output className="block text-sm text-muted-foreground">
              Checking your session…
            </output>
          }
        >
          {children}
        </Suspense>
      </div>
    </main>
  );
}
