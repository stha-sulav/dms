"use client";

import { useActionState } from "react";
import { FormField, FormSection } from "@/shared/components/form-layout";
import { Button } from "@/shared/components/ui/button";
import { Input } from "@/shared/components/ui/input";
import type { PhoneProfileState } from "../server/phone-profile-actions";

export function PhoneProfileForm({
  phone,
  verified,
  hasPending,
  canEdit,
  saveAction,
}: {
  phone?: string;
  verified: boolean;
  hasPending: boolean;
  canEdit: boolean;
  saveAction: (
    state: PhoneProfileState,
    form: FormData,
  ) => Promise<PhoneProfileState>;
}) {
  const [state, action, busy] = useActionState(saveAction, { status: "idle" });
  return (
    <section className="mt-8">
      <FormSection title="Phone number">
        {phone && (
          <p className="text-sm">
            {phone} {verified ? "(verified)" : "(unverified)"}
          </p>
        )}
        {hasPending && (
          <p className="text-sm">
            A phone change is awaiting verification. The verified number remains
            active until the code is accepted.
          </p>
        )}
        {canEdit ? (
          <>
            <form action={action} className="space-y-2">
              <input name="intent" type="hidden" value="save" />
              <FormField label="New phone number">
                {({ labelId: _labelId, ...field }) => (
                  <Input
                    {...field}
                    autoComplete="tel"
                    disabled={busy}
                    name="phone"
                    placeholder="+977"
                    required
                    type="tel"
                  />
                )}
              </FormField>
              <Button disabled={busy} type="submit">
                Send verification code
              </Button>
            </form>
            <form action={action} className="space-y-2">
              <FormField label="Phone verification code">
                {({ labelId: _labelId, ...field }) => (
                  <Input
                    {...field}
                    autoComplete="one-time-code"
                    disabled={busy}
                    inputMode="numeric"
                    name="code"
                    pattern="[0-9]{6}"
                    required
                  />
                )}
              </FormField>
              <Button
                disabled={busy}
                name="intent"
                type="submit"
                value="verify"
              >
                Verify phone number
              </Button>
            </form>
            {(phone || hasPending || state.status === "pending") && (
              <form action={action} className="flex flex-wrap gap-2">
                <Button
                  disabled={busy}
                  name="intent"
                  type="submit"
                  value="resend"
                  variant="outline"
                >
                  Resend code
                </Button>
                {(phone || hasPending) && (
                  <Button
                    disabled={busy}
                    name="intent"
                    type="submit"
                    value="remove"
                    variant="outline"
                  >
                    Remove phone number
                  </Button>
                )}
              </form>
            )}
          </>
        ) : (
          <p className="text-sm text-muted-foreground">
            Ask your administrator about changes to your phone number.
          </p>
        )}
        {busy && (
          <output className="block text-sm">Updating phone settings…</output>
        )}
        {!busy && state.status === "error" && (
          <p className="text-sm text-destructive" role="alert">
            {state.message}
          </p>
        )}
        {!busy && (state.status === "pending" || state.status === "saved") && (
          <output className="block text-sm">{state.message}</output>
        )}
      </FormSection>
    </section>
  );
}
