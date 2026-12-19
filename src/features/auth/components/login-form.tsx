"use client";

import {
  ArrowRight,
  Eye,
  EyeOff,
  LoaderCircle,
  LockKeyhole,
  Mail,
} from "lucide-react";
import { type ReactNode, useActionState, useState } from "react";
import {
  type LoginState,
  submitLogin,
} from "@/features/auth/server/session-actions";
import { Button } from "@/shared/components/ui/button";
import { Input } from "@/shared/components/ui/input";
import { Label } from "@/shared/components/ui/label";
import { BrowserTimezoneField } from "./browser-timezone-field";

const initialState: LoginState = { status: "idle" };

const iconClass =
  "pointer-events-none absolute inset-y-0 start-3 my-auto size-4 text-muted-foreground";

export function LoginForm({
  passwordAction,
}: {
  /** Shown below the password field, such as a recovery link. */
  passwordAction?: ReactNode;
} = {}) {
  const [state, action, isPending] = useActionState(submitLogin, initialState);
  const [isPasswordVisible, setIsPasswordVisible] = useState(false);
  const [email, setEmail] = useState("");
  const errors = state.status === "error" ? state.fieldErrors : undefined;
  const passwordError = errors?.password?.join(" ");
  const emailError = errors?.email?.join(" ");

  return (
    <form action={action} className="mt-6">
      <BrowserTimezoneField />
      <fieldset className="min-w-0 space-y-5" disabled={isPending}>
        <div className="space-y-2">
          <Label htmlFor="login-email" className="font-semibold">
            Email address
          </Label>
          <div className="relative">
            <Mail aria-hidden="true" className={iconClass} />
            <Input
              aria-describedby={emailError ? "login-email-error" : undefined}
              aria-invalid={Boolean(emailError)}
              autoComplete="username"
              className="h-11 ps-10"
              id="login-email"
              name="email"
              onChange={(event) => setEmail(event.currentTarget.value)}
              placeholder="you@example.com"
              required
              type="email"
              value={email}
            />
          </div>
          {emailError && (
            <p className="text-sm text-destructive" id="login-email-error">
              {emailError}
            </p>
          )}
        </div>
        <div className="space-y-2">
          <Label htmlFor="login-password" className="font-semibold">
            Password
          </Label>
          <div className="relative">
            <LockKeyhole aria-hidden="true" className={iconClass} />
            <Input
              aria-describedby={
                passwordError ? "login-password-error" : undefined
              }
              aria-invalid={Boolean(passwordError)}
              autoComplete="current-password"
              className="h-11 ps-10 pe-12"
              id="login-password"
              name="password"
              placeholder="Enter your password"
              required
              type={isPasswordVisible ? "text" : "password"}
            />
            <Button
              aria-controls="login-password"
              aria-label={isPasswordVisible ? "Hide password" : "Show password"}
              className="absolute inset-y-0 right-1 my-auto size-9 text-muted-foreground"
              onClick={() => setIsPasswordVisible(!isPasswordVisible)}
              size="icon"
              type="button"
              variant="ghost"
            >
              {isPasswordVisible ? (
                <EyeOff aria-hidden="true" />
              ) : (
                <Eye aria-hidden="true" />
              )}
            </Button>
          </div>
          {passwordError && (
            <p className="text-sm text-destructive" id="login-password-error">
              {passwordError}
            </p>
          )}
          {passwordAction && (
            <div className="flex justify-end">{passwordAction}</div>
          )}
        </div>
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
          {isPending ? "Signing in…" : "Sign in"}
          {!isPending && <ArrowRight aria-hidden="true" />}
        </Button>
      </fieldset>
      <output className="mt-3 block text-sm text-destructive">
        {isPending ? (
          <span className="sr-only">Signing in.</span>
        ) : (
          state.status === "error" && state.message
        )}
      </output>
    </form>
  );
}
