import { HeartPulse } from "lucide-react";
import Link from "next/link";
import type { ReactNode } from "react";
import { VerificationEmailProvider } from "@/features/auth/components/verification-email-context";

export default function AuthLayout({ children }: { children: ReactNode }) {
  return (
    <main className="flex flex-1 flex-col items-center bg-muted/50 px-4 py-8 sm:px-6 sm:py-12">
      <div className="w-full max-w-lg">
        <Link
          href="/"
          className="mx-auto mb-6 flex w-fit items-center justify-center gap-3 rounded-lg sm:mb-8"
        >
          <span className="grid size-9 shrink-0 place-items-center rounded-lg bg-primary text-primary-foreground">
            <HeartPulse aria-hidden="true" className="size-5" />
          </span>
          <span className="font-heading font-semibold text-sm sm:text-base">
            Diabetes Management System
          </span>
        </Link>
        <VerificationEmailProvider>{children}</VerificationEmailProvider>
      </div>
    </main>
  );
}
