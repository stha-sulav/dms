"use client";

import { CheckCircle2, LoaderCircle } from "lucide-react";
import { startTransition, useEffect, useRef, useState } from "react";
import {
  type PasswordResetResult,
  type RecoveryRequestResult,
  submitPasswordReset,
  submitRecoveryRequest,
} from "@/features/auth/server/password-recovery-actions";
import { Button } from "@/shared/components/ui/button";
import { Input } from "@/shared/components/ui/input";
import { Label } from "@/shared/components/ui/label";
import { FieldError, PasswordField } from "./new-password-field";
import {
  getResendDeadline,
  getResendSecondsRemaining,
  RESEND_COOLDOWN_SECONDS,
} from "./resend-cooldown";
import { useVerificationEmail } from "./verification-email-context";

type Operation = "reset" | "resend";
type Feedback =
  | PasswordResetResult
  | Extract<RecoveryRequestResult, { status: "accepted" }>;

export function ResetPasswordForm() {
  const { recoveryHandoff, setRecoveryHandoff } = useVerificationEmail();
  const [email, setEmail] = useState(recoveryHandoff?.email ?? "");
  const [code, setCode] = useState("");
  const [feedback, setFeedback] = useState<Feedback>();
  const [operation, setOperation] = useState<Operation>();
  const inFlight = useRef(false);
  const resendAt = useRef(recoveryHandoff?.resendAt ?? 0);
  const [secondsRemaining, setSecondsRemaining] = useState<number | null>(
    recoveryHandoff ? null : 0,
  );
  const isCoolingDown = secondsRemaining !== 0;
  const isReset = feedback?.status === "reset";

  useEffect(() => {
    if (!isCoolingDown || isReset) return;
    function updateCountdown() {
      setSecondsRemaining(
        getResendSecondsRemaining(resendAt.current, Date.now()),
      );
    }
    startTransition(updateCountdown);
    const timer = window.setInterval(updateCountdown, 250);
    return () => window.clearInterval(timer);
  }, [isCoolingDown, isReset]);

  async function submit(intent: Operation, data: FormData) {
    if (inFlight.current || isReset) return;
    if (intent === "resend" && Date.now() < resendAt.current) return;
    inFlight.current = true;
    setOperation(intent);
    setFeedback(undefined);

    try {
      const result =
        intent === "reset"
          ? await submitPasswordReset(data)
          : await submitRecoveryRequest(data);
      if (result.status === "accepted") {
        resendAt.current = getResendDeadline(Date.now());
        setSecondsRemaining(RESEND_COOLDOWN_SECONDS);
        setCode("");
      }
      if (result.status === "reset") {
        setCode("");
        setRecoveryHandoff(undefined);
      }
      setFeedback(result);
    } catch {
      setFeedback({
        status: "error",
        message:
          "We could not process your request right now. Try again later.",
      });
    } finally {
      inFlight.current = false;
      setOperation(undefined);
    }
  }

  if (isReset) return <PasswordResetSuccess />;

  const errors =
    feedback?.status === "error" ? feedback.fieldErrors : undefined;
  const resetErrors = errors?.code;
  const passwordErrors = errors?.password;
  const confirmationErrors = errors?.confirmPassword;

  return (
    <>
      <p className="mt-2 text-sm leading-relaxed text-muted-foreground">
        Enter the six-digit code from your recovery email and choose a new
        password.
      </p>
      <form
        action={(data) => submit("reset", data)}
        className="mt-6"
        noValidate
      >
        <fieldset className="min-w-0 space-y-5" disabled={Boolean(operation)}>
          <div className="space-y-2">
            <Label htmlFor="reset-email">Email address</Label>
            <Input
              aria-describedby={errors?.email ? "reset-email-error" : undefined}
              aria-invalid={Boolean(errors?.email)}
              autoComplete="username"
              className="h-11"
              id="reset-email"
              name="email"
              onChange={(event) => setEmail(event.currentTarget.value)}
              required
              type="email"
              value={email}
            />
            <FieldError errors={errors?.email} id="reset-email-error" />
          </div>
          <div className="space-y-2">
            <Label htmlFor="recovery-code">Recovery code</Label>
            <Input
              aria-describedby={resetErrors ? "recovery-code-error" : undefined}
              aria-invalid={Boolean(resetErrors)}
              autoComplete="one-time-code"
              className="h-11 font-mono tracking-widest"
              id="recovery-code"
              inputMode="numeric"
              name="code"
              onChange={(event) => setCode(event.currentTarget.value)}
              required
              type="text"
              value={code}
            />
            <FieldError errors={resetErrors} id="recovery-code-error" />
          </div>
          <PasswordField
            errors={passwordErrors}
            idPrefix="reset"
            label="New password"
            name="password"
            showRequirements
          />
          <PasswordField
            errors={confirmationErrors}
            idPrefix="reset"
            label="Confirm new password"
            name="confirmPassword"
          />
          <Button className="h-11 w-full" type="submit">
            {operation === "reset" && (
              <LoaderCircle
                aria-hidden="true"
                className="motion-safe:animate-spin"
              />
            )}
            {operation === "reset" ? "Resetting password…" : "Reset password"}
          </Button>
          <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
            <Button
              className="min-h-10"
              disabled={isCoolingDown}
              onClick={() => {
                const data = new FormData();
                data.set("email", email);
                void submit("resend", data);
              }}
              type="button"
              variant="outline"
            >
              {operation === "resend" && (
                <LoaderCircle
                  aria-hidden="true"
                  className="motion-safe:animate-spin"
                />
              )}
              {operation === "resend"
                ? "Requesting code…"
                : "Resend recovery code"}
            </Button>
            {isCoolingDown && secondsRemaining !== null && (
              <span
                aria-hidden="true"
                className="text-sm text-muted-foreground tabular-nums"
              >
                Try again in {secondsRemaining}s
              </span>
            )}
          </div>
        </fieldset>
        <div aria-atomic="true" aria-live="polite">
          {feedback && "message" in feedback && (
            <p
              className={
                feedback.status === "error"
                  ? "mt-4 rounded-lg border border-destructive/30 bg-destructive/5 p-3 text-sm text-destructive"
                  : "mt-4 rounded-lg border border-teal-200 bg-teal-50 p-3 text-sm dark:border-teal-900 dark:bg-teal-950/50"
              }
            >
              {feedback.message}
            </p>
          )}
        </div>
        <output className="sr-only">
          {operation === "reset" && "Resetting your password."}
          {operation === "resend" && "Requesting a recovery code."}
          {!operation &&
            (isCoolingDown
              ? "Resend is temporarily disabled."
              : "You can request a recovery code now.")}
          {feedback?.status === "error" &&
            [errors?.email, resetErrors, passwordErrors, confirmationErrors]
              .flat()
              .filter(Boolean)
              .join(" ")}
        </output>
      </form>
    </>
  );
}

export function PasswordResetSuccess() {
  const successRef = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    successRef.current?.focus();
  }, []);

  return (
    <div className="mt-6 flex items-start gap-3 rounded-xl border border-teal-200 bg-teal-50 p-4 dark:border-teal-900 dark:bg-teal-950/50">
      <CheckCircle2
        aria-hidden="true"
        className="mt-0.5 size-5 shrink-0 text-teal-800 dark:text-teal-200"
      />
      <div>
        <h2
          aria-describedby="password-reset-success"
          className="font-semibold"
          ref={successRef}
          tabIndex={-1}
        >
          Your password has been reset successfully.
        </h2>
        <p
          className="mt-1 text-sm text-muted-foreground"
          id="password-reset-success"
        >
          You can now sign in with your new password.
        </p>
      </div>
    </div>
  );
}
