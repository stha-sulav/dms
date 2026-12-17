"use client";

import { Eye, EyeOff, LoaderCircle } from "lucide-react";
import { useActionState, useState } from "react";
import {
  type LoginState,
  submitLogin,
} from "@/features/auth/server/session-actions";
import { Button } from "@/shared/components/ui/button";
import { Input } from "@/shared/components/ui/input";
import { Label } from "@/shared/components/ui/label";
import { BrowserTimezoneField } from "./browser-timezone-field";

const initialState: LoginState = { status: "idle" };

export function LoginForm() {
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
          <Label htmlFor="login-email">Email address</Label>
          <Input
            aria-describedby={emailError ? "login-email-error" : undefined}
            aria-invalid={Boolean(emailError)}
            autoComplete="username"
            className="h-11"
            id="login-email"
            name="email"
            onChange={(event) => setEmail(event.currentTarget.value)}
            required
            type="email"
            value={email}
          />
          {emailError && (
            <p className="text-sm text-destructive" id="login-email-error">
              {emailError}
            </p>
          )}
        </div>
        <div className="space-y-2">
          <Label htmlFor="login-password">Password</Label>
          <div className="relative">
            <Input
              aria-describedby={
                passwordError ? "login-password-error" : undefined
              }
              aria-invalid={Boolean(passwordError)}
              autoComplete="current-password"
              className="h-11 pr-12"
              id="login-password"
              name="password"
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
