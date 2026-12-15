import { HeartPulse } from "lucide-react";
import type { ReactNode } from "react";
import { VerificationEmailProvider } from "@/features/auth/components/verification-email-context";

export default function AuthLayout({ children }: { children: ReactNode }) {
  return (
    <main className="flex flex-1 flex-col items-center bg-muted/50 px-4 py-8 sm:px-6 sm:py-12">
      <div className="w-full max-w-lg">
        <div className="mb-6 flex items-center justify-center gap-3 sm:mb-8">
          <span className="grid size-9 shrink-0 place-items-center rounded-lg bg-teal-100 text-teal-800 dark:bg-teal-950 dark:text-teal-200">
            <HeartPulse aria-hidden="true" className="size-5" />
          </span>
          <span className="text-sm font-semibold sm:text-base">
            Diabetes Management System
          </span>
        </div>
        <VerificationEmailProvider>{children}</VerificationEmailProvider>
      </div>
    </main>
  );
}
