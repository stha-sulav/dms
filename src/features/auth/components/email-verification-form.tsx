"use client";

import { CheckCircle2, LoaderCircle } from "lucide-react";
import {
  useActionState,
  useEffect,
  useRef,
  useState,
  useTransition,
} from "react";
import {
  type EmailConfirmationResult,
  type ResendConfirmationResult,
  submitConfirmationResend,
  submitEmailConfirmation,
  submitPatientSetupRetry,
} from "@/features/auth/server/email-verification-actions";
import { Button } from "@/shared/components/ui/button";
import { Input } from "@/shared/components/ui/input";
import { Label } from "@/shared/components/ui/label";
import {
  getResendSecondsRemaining,
  RESEND_COOLDOWN_SECONDS,
} from "./resend-cooldown";
import { useVerificationEmail } from "./verification-email-context";

type Feedback =
  | EmailConfirmationResult
  | Extract<ResendConfirmationResult, { status: "accepted" }>;

export function EmailVerification() {
  const { registrationEmail } = useVerificationEmail();
  return (
    <EmailVerificationForm
      initialEmail={registrationEmail}
      key={registrationEmail}
    />
  );
}

function EmailVerificationForm({ initialEmail }: { initialEmail: string }) {
  const [email, setEmail] = useState(initialEmail);
  const [code, setCode] = useState("");
  const [feedback, setFeedback] = useState<Feedback>();
  const [operation, setOperation] = useState<"verify" | "resend">();
  const [isPending, startTransition] = useTransition();
  const requestInFlight = useRef(false);
  const successRef = useRef<HTMLHeadingElement>(null);
  const resendDeadline = useRef(0);
  const [secondsRemaining, setSecondsRemaining] = useState(0);
  const isVerified = feedback?.status === "verified";
  const isResendCoolingDown = secondsRemaining > 0;

  useEffect(() => {
    if (isVerified) successRef.current?.focus();
  }, [isVerified]);

  useEffect(() => {
    if (!isResendCoolingDown) return;
    const timer = window.setInterval(() => {
      setSecondsRemaining(
        getResendSecondsRemaining(resendDeadline.current, Date.now()),
      );
    }, 250);
    return () => window.clearInterval(timer);
  }, [isResendCoolingDown]);

  function submit(intent: "verify" | "resend") {
    if (requestInFlight.current || isPending || isVerified) return;
    if (intent === "resend" && Date.now() < resendDeadline.current) return;

    const data = new FormData();
    data.set("email", email);
    if (intent === "verify") data.set("code", code);

    requestInFlight.current = true;
    setOperation(intent);
    setFeedback(undefined);
    startTransition(async () => {
      try {
        const result =
          intent === "verify"
            ? await submitEmailConfirmation(data)
            : await submitConfirmationResend(data);

        if (result.status === "accepted") {
          resendDeadline.current = Date.now() + RESEND_COOLDOWN_SECONDS * 1000;
          setSecondsRemaining(RESEND_COOLDOWN_SECONDS);
        }
        if (result.status === "verified") setCode("");
        setFeedback(result);
      } catch {
        setFeedback({
          status: "error",
          message:
            "We could not process your request right now. Try again later.",
        });
      } finally {
        requestInFlight.current = false;
      }
    });
  }

  if (isVerified) {
    return (
      <div className="mt-6 flex items-start gap-3 rounded-xl border border-teal-200 bg-teal-50 p-4 dark:border-teal-900 dark:bg-teal-950/50">
        <CheckCircle2
          aria-hidden="true"
          className="mt-0.5 size-5 shrink-0 text-teal-800 dark:text-teal-200"
        />
        <div>
          <h2
            aria-describedby="verification-success"
            className="font-semibold"
            ref={successRef}
            tabIndex={-1}
          >
            Email verified
          </h2>
          <p
            className="mt-1 text-sm leading-relaxed text-muted-foreground"
            id="verification-success"
          >
            Your patient account is ready. You can now sign in.
          </p>
        </div>
      </div>
    );
  }

  const fieldErrors =
    feedback?.status === "error" ? feedback.fieldErrors : undefined;
  const emailError = fieldErrors?.email?.join(" ");
  const codeError = fieldErrors?.code?.join(" ");
  const isResending = isPending && operation === "resend";
  const isVerifying = isPending && operation === "verify";

  return (
    <>
      <p className="mt-2 text-sm leading-relaxed text-muted-foreground">
        Enter the email address you registered with and the six-digit code from
        your verification email. Check your spam folder if you do not see it.
      </p>
      <form
        className="mt-6"
        method="post"
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          submit("verify");
        }}
      >
        <fieldset className="min-w-0 space-y-5" disabled={isPending}>
          <div className="space-y-2">
            <Label htmlFor="verify-email">Email address</Label>
            <Input
              aria-describedby={emailError ? "verify-email-error" : undefined}
              aria-invalid={Boolean(emailError)}
              autoComplete="email"
              className="h-11"
              id="verify-email"
              name="email"
              onChange={(event) => {
                setEmail(event.currentTarget.value);
                setFeedback(undefined);
              }}
              required
              type="email"
              value={email}
            />
            {emailError && (
              <p className="text-sm text-destructive" id="verify-email-error">
                {emailError}
              </p>
            )}
          </div>
          <div className="space-y-2">
            <Label htmlFor="confirmation-code">Confirmation code</Label>
            <Input
              aria-describedby={
                codeError ? "confirmation-code-error" : undefined
              }
              aria-invalid={Boolean(codeError)}
              autoComplete="one-time-code"
              className="h-11 font-mono tracking-widest"
              id="confirmation-code"
              inputMode="numeric"
              name="code"
              onChange={(event) => {
                setCode(event.currentTarget.value);
                if (feedback?.status === "error") setFeedback(undefined);
              }}
              placeholder="6-digit code"
              required
              type="text"
              value={code}
            />
            {codeError && (
              <p
                className="text-sm text-destructive"
                id="confirmation-code-error"
              >
                {codeError}
              </p>
            )}
          </div>
          <Button className="w-full" size="action" type="submit">
            {isVerifying && (
              <LoaderCircle
                aria-hidden="true"
                className="motion-safe:animate-spin"
              />
            )}
            {isVerifying ? "Verifying…" : "Verify email"}
          </Button>
          <div className="flex flex-wrap items-center gap-3">
            <span className="text-sm text-muted-foreground">
              Didn’t get a code?
            </span>
            <Button
              size="action"
              disabled={isResendCoolingDown}
              onClick={() => submit("resend")}
              type="button"
              variant="outline"
            >
              {isResending && (
                <LoaderCircle
                  aria-hidden="true"
                  className="motion-safe:animate-spin"
                />
              )}
              {isResending ? "Requesting code…" : "Resend code"}
            </Button>
            {isResendCoolingDown && (
              <span className="text-sm text-muted-foreground tabular-nums">
                Try again in {secondsRemaining}s
              </span>
            )}
          </div>
        </fieldset>
        <div aria-atomic="true" aria-live="polite">
          {feedback && "message" in feedback && (
            <p
              className={
                feedback.status !== "accepted"
                  ? "mt-4 rounded-lg border border-destructive/30 bg-destructive/5 p-3 text-sm text-destructive"
                  : "mt-4 rounded-lg border border-teal-200 bg-teal-50 p-3 text-sm dark:border-teal-900 dark:bg-teal-950/50"
              }
            >
              {feedback.message}
            </p>
          )}
        </div>
        <output className="sr-only">
          {isVerifying && "Verifying your email."}
          {isResending && "Requesting a confirmation code."}
          {!isPending &&
            feedback?.status === "accepted" &&
            (isResendCoolingDown
              ? `You can resend in ${RESEND_COOLDOWN_SECONDS} seconds.`
              : "You can resend now.")}
        </output>
      </form>
      <PatientSetupRetry email={email} />
    </>
  );
}

function PatientSetupRetry({ email }: { email: string }) {
  const [state, retry, pending] = useActionState(submitPatientSetupRetry, {
    status: "idle",
  });
  return (
    <details className="mt-5">
      <summary className="cursor-pointer text-sm font-medium">
        Retry patient account setup
      </summary>
      <form action={retry} className="mt-3 space-y-3">
        <fieldset
          className="space-y-3"
          disabled={pending || state.status === "ready"}
        >
          <div className="space-y-2">
            <Label htmlFor="setup-email">Email address</Label>
            <Input
              autoComplete="email"
              defaultValue={email}
              id="setup-email"
              name="email"
              required
              type="email"
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="setup-password">Password</Label>
            <Input
              autoComplete="current-password"
              id="setup-password"
              name="password"
              required
              type="password"
            />
          </div>
          <Button size="action" type="submit" variant="outline">
            {pending ? "Retrying…" : "Complete setup"}
          </Button>
        </fieldset>
        {state.message && (
          <p aria-live="polite" className="text-sm">
            {state.message}
          </p>
        )}
      </form>
    </details>
  );
}
