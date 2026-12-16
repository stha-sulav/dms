"use client";

import { LoaderCircle } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { emailSchema } from "@/features/auth/schemas/email-schema";
import {
  type RecoveryRequestResult,
  submitRecoveryRequest,
} from "@/features/auth/server/password-recovery-actions";
import { RouteButton } from "@/shared/components/route-button";
import { Button } from "@/shared/components/ui/button";
import { Input } from "@/shared/components/ui/input";
import { Label } from "@/shared/components/ui/label";
import { getResendDeadline } from "./resend-cooldown";
import { useVerificationEmail } from "./verification-email-context";

export function ForgotPasswordForm() {
  const { setRecoveryHandoff } = useVerificationEmail();
  const [email, setEmail] = useState("");
  const [feedback, setFeedback] = useState<RecoveryRequestResult>();
  const [isPending, setIsPending] = useState(false);
  const requestInFlight = useRef(false);
  const handoff = useRef<{ email: string; resendAt: number }>(undefined);
  const successRef = useRef<HTMLHeadingElement>(null);
  const isAccepted = feedback?.status === "accepted";
  const emailError =
    feedback?.status === "error" && feedback.fieldErrors?.email?.join(" ");

  useEffect(() => {
    if (isAccepted) successRef.current?.focus();
  }, [isAccepted]);

  async function submit(data: FormData) {
    if (requestInFlight.current || isAccepted) return;
    requestInFlight.current = true;
    setIsPending(true);
    setFeedback(undefined);
    try {
      const result = await submitRecoveryRequest(data);
      if (result.status === "accepted") {
        const normalized = emailSchema.safeParse(data.get("email"));
        if (normalized.success) {
          handoff.current = {
            email: normalized.data,
            resendAt: getResendDeadline(Date.now()),
          };
        }
      }
      setFeedback(result);
    } catch {
      setFeedback({
        status: "error",
        message:
          "Password recovery is temporarily unavailable. Try again later.",
      });
    } finally {
      requestInFlight.current = false;
      setIsPending(false);
    }
  }

  if (isAccepted) {
    return (
      <div className="mt-6 rounded-xl border border-teal-200 bg-teal-50 p-4 dark:border-teal-900 dark:bg-teal-950/50">
        <h2
          aria-describedby="recovery-request-feedback"
          className="font-semibold"
          ref={successRef}
          tabIndex={-1}
        >
          Check your email
        </h2>
        <p
          className="mt-1 text-sm text-muted-foreground"
          id="recovery-request-feedback"
        >
          {feedback.message}
        </p>
        <div className="mt-3 flex flex-wrap items-center gap-3">
          <RouteButton
            variant="default"
            href="/reset-password"
            onNavigate={() => setRecoveryHandoff(handoff.current)}
          >
            Continue to reset password
          </RouteButton>
          <RouteButton href="/login">Back to login</RouteButton>
        </div>
      </div>
    );
  }

  return (
    <>
      <p className="mt-2 text-sm leading-relaxed text-muted-foreground">
        Enter the email address you use to sign in to request a password reset
        code.
      </p>
      <form action={submit} className="mt-6" noValidate>
        <fieldset className="min-w-0 space-y-5" disabled={isPending}>
          <div className="space-y-2">
            <Label htmlFor="recovery-request-email">Email address</Label>
            <Input
              aria-describedby={
                emailError ? "recovery-request-email-error" : undefined
              }
              aria-invalid={Boolean(emailError)}
              autoComplete="email"
              className="h-11"
              id="recovery-request-email"
              name="email"
              onChange={(event) => setEmail(event.currentTarget.value)}
              required
              type="email"
              value={email}
            />
            {emailError && (
              <p
                className="text-sm text-destructive"
                id="recovery-request-email-error"
              >
                {emailError}
              </p>
            )}
          </div>
          <Button className="w-full" size="action" type="submit">
            {isPending && (
              <LoaderCircle
                aria-hidden="true"
                className="motion-safe:animate-spin"
              />
            )}
            {isPending ? "Sending reset code…" : "Send reset code"}
          </Button>
        </fieldset>
        <output className="mt-3 block text-sm text-destructive">
          {isPending ? (
            <span className="sr-only">Requesting a reset code.</span>
          ) : (
            feedback?.status === "error" && (emailError || feedback.message)
          )}
        </output>
      </form>
      <div className="mt-4 flex flex-wrap items-center gap-3">
        <RouteButton
          href="/reset-password"
          onNavigate={() => setRecoveryHandoff(undefined)}
        >
          Already have a recovery code?
        </RouteButton>
        <RouteButton href="/login">Back to login</RouteButton>
      </div>
    </>
  );
}
