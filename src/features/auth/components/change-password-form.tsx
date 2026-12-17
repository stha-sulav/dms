"use client";

import { useActionState } from "react";
import { Button } from "@/shared/components/ui/button";
import { Input } from "@/shared/components/ui/input";
import { Label } from "@/shared/components/ui/label";
import { challengePasswordRequirements } from "../schemas/password-challenge-schema";
import type { PasswordChallengeFormState } from "../server/password-challenge-actions";
import { BrowserTimezoneField } from "./browser-timezone-field";
import { FieldError, PasswordField } from "./new-password-field";

export function ChangePasswordForm({
  email,
  requiresFullName,
  submit,
  cancel,
}: {
  email?: string;
  requiresFullName: boolean;
  submit: (
    state: PasswordChallengeFormState,
    formData: FormData,
  ) => Promise<PasswordChallengeFormState>;
  cancel: () => Promise<void>;
}) {
  const [state, action, isPending] = useActionState(submit, { status: "idle" });
  const errors = state.status === "error" ? state.fieldErrors : undefined;

  return (
    <>
      <form action={action} className="mt-6 space-y-4">
        <BrowserTimezoneField />
        {email && (
          <div className="space-y-2">
            <Label htmlFor="change-password-email">Email address</Label>
            <Input
              autoComplete="username"
              className="h-11"
              id="change-password-email"
              readOnly
              type="email"
              value={email}
            />
          </div>
        )}
        {requiresFullName && (
          <div className="space-y-2">
            <Label htmlFor="change-password-full-name">Full name</Label>
            <Input
              aria-describedby={
                errors?.fullName ? "change-password-full-name-error" : undefined
              }
              aria-invalid={Boolean(errors?.fullName)}
              autoComplete="name"
              className="h-11"
              id="change-password-full-name"
              name="fullName"
              required
            />
            <FieldError
              errors={errors?.fullName}
              id="change-password-full-name-error"
            />
          </div>
        )}
        <PasswordField
          errors={errors?.password}
          idPrefix="change-password"
          label="New password"
          name="password"
          requirements={challengePasswordRequirements}
        />
        <PasswordField
          errors={errors?.confirmPassword}
          idPrefix="change-password"
          label="Confirm new password"
          name="confirmPassword"
        />
        {state.status === "error" && (
          <p className="text-sm text-destructive" role="alert">
            {state.message}
          </p>
        )}
        <Button
          className="w-full"
          size="action"
          disabled={isPending}
          type="submit"
        >
          {isPending ? "Setting password…" : "Set password and continue"}
        </Button>
      </form>
      <form action={cancel} className="mt-2">
        <Button
          size="action"
          disabled={isPending}
          type="submit"
          variant="outline"
        >
          Back to sign in
        </Button>
      </form>
    </>
  );
}
