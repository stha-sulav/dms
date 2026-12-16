"use client";

import { CheckCircle2, LoaderCircle, Mail } from "lucide-react";
import { useActionState, useEffect, useRef, useState } from "react";
import { emailSchema } from "@/features/auth/schemas/email-schema";
import {
  type RegistrationState,
  submitRegistration,
} from "@/features/auth/server/registration-action";
import { RouteButton } from "@/shared/components/route-button";
import { Button } from "@/shared/components/ui/button";
import { Input } from "@/shared/components/ui/input";
import { Label } from "@/shared/components/ui/label";
import { FieldError, PasswordField } from "./new-password-field";
import { useVerificationEmail } from "./verification-email-context";

const initialState: RegistrationState = { status: "idle" };

const identityFields = [
  {
    name: "fullName",
    label: "Full name",
    type: "text",
    autoComplete: "name",
  },
  {
    name: "email",
    label: "Email address",
    type: "email",
    autoComplete: "email",
  },
] as const;

export function RegistrationForm() {
  const { setRegistrationEmail } = useVerificationEmail();
  const [state, action, isPending] = useActionState(
    submitRegistration,
    initialState,
  );
  const [identity, setIdentity] = useState({ fullName: "", email: "" });
  const feedbackRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (state.status !== "idle") feedbackRef.current?.focus();
  }, [state]);

  if (
    state.status === "check-email" ||
    state.status === "confirmed" ||
    state.status === "ready"
  ) {
    const isReady = state.status === "ready";
    const isConfirmed = state.status !== "check-email";
    const Icon = isConfirmed ? CheckCircle2 : Mail;

    return (
      <div
        className="mt-6 flex items-start gap-3 rounded-xl border border-teal-200 bg-teal-50 p-4 dark:border-teal-900 dark:bg-teal-950/50"
        ref={feedbackRef}
        tabIndex={-1}
      >
        <Icon
          aria-hidden="true"
          className="mt-0.5 size-5 shrink-0 text-teal-800 dark:text-teal-200"
        />
        <div>
          <h2 className="font-semibold">
            {isConfirmed ? "Account confirmed" : "Check your email"}
          </h2>
          <p className="mt-1 text-sm leading-relaxed text-muted-foreground">
            {isReady
              ? "Your patient account is ready. You can now sign in."
              : isConfirmed
                ? "Your email is confirmed. Continue to patient account setup before signing in."
                : "If a verification email arrives, use the code to verify your email. Check your spam folder if you do not see a message."}
          </p>
          <div className="mt-3 flex flex-wrap items-center gap-3">
            <RouteButton
              variant="default"
              href={isReady ? "/login" : "/verify-email"}
              onNavigate={() => {
                const email = emailSchema.safeParse(identity.email);
                setRegistrationEmail(email.success ? email.data : "");
              }}
            >
              {isReady
                ? "Sign in"
                : isConfirmed
                  ? "Continue to patient account setup"
                  : "Continue to email verification"}
            </RouteButton>
            {!isReady && <RouteButton href="/login">Sign in</RouteButton>}
          </div>
        </div>
      </div>
    );
  }

  const fieldErrors = state.status === "error" ? state.fieldErrors : undefined;

  return (
    <form action={action} className="mt-6">
      {state.status === "error" && (
        <div
          className="mb-5 rounded-lg border border-destructive/30 bg-destructive/5 p-3 text-sm text-destructive"
          ref={feedbackRef}
          tabIndex={-1}
        >
          {state.message}
        </div>
      )}
      <fieldset className="min-w-0 space-y-5" disabled={isPending}>
        {identityFields.map(({ name, label, type, autoComplete }) => {
          const id = `register-${name}`;
          const errorId = `${id}-error`;
          const errors = fieldErrors?.[name];

          return (
            <div className="space-y-2" key={name}>
              <Label htmlFor={id}>{label}</Label>
              <Input
                aria-describedby={errors?.length ? errorId : undefined}
                aria-invalid={Boolean(errors?.length)}
                autoComplete={autoComplete}
                className="h-11"
                id={id}
                name={name}
                onChange={(event) =>
                  setIdentity({
                    ...identity,
                    [name]: event.currentTarget.value,
                  })
                }
                required
                type={type}
                value={identity[name]}
              />
              <FieldError errors={errors} id={errorId} />
            </div>
          );
        })}
        <PasswordField
          idPrefix="register"
          errors={fieldErrors?.password}
          label="Password"
          name="password"
          showRequirements
        />
        <PasswordField
          idPrefix="register"
          errors={fieldErrors?.confirmPassword}
          label="Confirm password"
          name="confirmPassword"
        />
        <Button
          className="w-full"
          size="action"
          disabled={isPending}
          type="submit"
        >
          {isPending && (
            <LoaderCircle
              aria-hidden="true"
              className="motion-safe:animate-spin"
            />
          )}
          {isPending ? "Creating account…" : "Create account"}
        </Button>
      </fieldset>
      <output className="sr-only">
        {isPending ? "Creating account." : ""}
      </output>
      <div className="mt-4 flex flex-wrap items-center gap-3">
        <RouteButton href="/verify-email">
          Already have a confirmation code?
        </RouteButton>
        <RouteButton href="/login">Sign in</RouteButton>
      </div>
    </form>
  );
}
