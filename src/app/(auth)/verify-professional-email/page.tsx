import type { Metadata } from "next";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { ProfessionalVerificationForm } from "@/features/auth/components/professional-verification-form";
import { manageProfessionalVerification } from "@/features/auth/server/professional-email-verification";
import { FormLoading } from "@/shared/components/loading-state";

export const metadata: Metadata = {
  title: "Verify professional email | Diabetes Management System",
};

async function ProfessionalEmailVerification() {
  const state = await manageProfessionalVerification(await cookies(), "read");
  if (state.status !== "ready")
    redirect("/login?professionalEmail=unavailable");
  return (
    <section
      className="rounded-2xl border bg-card p-5 text-card-foreground shadow-sm sm:p-8"
      aria-labelledby="professional-email-heading"
    >
      <h1
        id="professional-email-heading"
        className="text-2xl font-semibold tracking-tight sm:text-3xl"
      >
        Verify your professional email
      </h1>
      <p className="mt-3 text-sm text-muted-foreground">
        Request a code for {state.destination}. After verifying your email, sign
        in with your new password.
      </p>
      <p className="mt-2 text-sm text-muted-foreground">
        This verification session expires within five minutes.
      </p>
      <ProfessionalVerificationForm hasRequestedCode={state.hasRequestedCode} />
    </section>
  );
}

export default function VerifyProfessionalEmailPage() {
  return (
    <Suspense fallback={<FormLoading label="Checking verification session" />}>
      <ProfessionalEmailVerification />
    </Suspense>
  );
}
