"use client";

import Link from "next/link";
import { useActionState } from "react";
import { Button } from "@/shared/components/ui/button";
import { Input } from "@/shared/components/ui/input";
import {
  type ProvisioningFormState,
  submitProfessionalCreation,
  submitProfessionalRecovery,
} from "../server/professional-provisioning-actions";

const initial: ProvisioningFormState = { status: "idle" };
const feedback: Record<string, string> = {
  accepted:
    "Cognito accepted the invitation request. Mailbox delivery is unconfirmed.",
  error: "Check the form and try again.",
  duplicate: "A provisioning operation already exists for this email.",
  conflict:
    "A provisioning operation has different account details for this email.",
  busy: "Another request is processing this operation. Check its status before trying again.",
  pending:
    "Provisioning is pending. Open the operation to check its status and recovery options.",
  unknown:
    "Cognito may have accepted the request. Check with the recipient before resending.",
  review: "This operation requires owner review.",
  cooldown:
    "Wait five minutes after the previous invitation attempt before resending.",
  "password-completed":
    "The professional has already set their password and can verify their email.",
  "email-verified": "The professional has verified their email.",
  denied: "Your access could not be confirmed. Sign in again and retry.",
  disabled: "Professional provisioning is disabled.",
  unavailable:
    "The operation could not be confirmed. Check its status before trying again.",
};

function ProvisioningFeedback({
  state,
  link,
}: {
  state: ProvisioningFormState;
  link?: boolean;
}) {
  if (state.status === "idle") return null;
  return (
    <div className="space-y-2 text-sm">
      <output className="block">
        {state.message ?? feedback[state.status]}
      </output>
      {state.id && link && (
        <Link
          className="underline"
          href={`/admin/users/provisioning/${state.id}`}
        >
          Open provisioning operation
        </Link>
      )}
    </div>
  );
}

export function ProfessionalCreationForm() {
  const [state, submit, pending] = useActionState(
    submitProfessionalCreation,
    initial,
  );
  const fieldErrors = state.fieldErrors;
  return (
    <form
      action={submit}
      className="space-y-4 rounded-xl border bg-card p-5 text-card-foreground"
    >
      <fieldset disabled={pending} className="space-y-4">
        <legend className="mb-4 text-sm text-muted-foreground">
          All fields are required.
        </legend>
        <div className="space-y-1.5">
          <label htmlFor="professional-name" className="text-dms-label">
            Full name
          </label>
          <Input
            id="professional-name"
            name="fullName"
            required
            maxLength={150}
            autoComplete="off"
            aria-invalid={!!fieldErrors?.fullName}
            aria-describedby={
              fieldErrors?.fullName && "professional-name-error"
            }
          />
          {fieldErrors?.fullName && (
            <p
              id="professional-name-error"
              className="text-sm text-destructive"
            >
              {fieldErrors.fullName[0]}
            </p>
          )}
        </div>
        <div className="space-y-1.5">
          <label htmlFor="professional-email" className="text-dms-label">
            Email address
          </label>
          <Input
            id="professional-email"
            name="email"
            required
            type="email"
            maxLength={255}
            autoComplete="off"
            aria-invalid={!!fieldErrors?.email}
            aria-describedby={fieldErrors?.email && "professional-email-error"}
          />
          {fieldErrors?.email && (
            <p
              id="professional-email-error"
              className="text-sm text-destructive"
            >
              {fieldErrors.email[0]}
            </p>
          )}
        </div>
        <div className="space-y-1.5">
          <label htmlFor="professional-role" className="text-dms-label">
            Professional role
          </label>
          <select
            id="professional-role"
            name="role"
            defaultValue=""
            required
            className="block w-full rounded-lg border border-input bg-background p-2 text-sm"
            aria-invalid={!!fieldErrors?.role}
            aria-describedby={fieldErrors?.role && "professional-role-error"}
          >
            <option value="" disabled>
              Select a role
            </option>
            <option value="DOCTOR">Doctor</option>
            <option value="NUTRITIONIST">Nutritionist</option>
          </select>
          {fieldErrors?.role && (
            <p
              id="professional-role-error"
              className="text-sm text-destructive"
            >
              Select Doctor or Nutritionist.
            </p>
          )}
        </div>
        <Button type="submit" size="action">
          {pending
            ? "Creating account…"
            : "Create account and request invitation"}
        </Button>
      </fieldset>
      <ProvisioningFeedback state={state} link />
    </form>
  );
}

export function ProfessionalRecoveryForm({
  id,
  mode,
}: {
  id: string;
  mode: "recover" | "resend";
}) {
  const [state, submit, pending] = useActionState(
    submitProfessionalRecovery,
    initial,
  );
  return (
    <form action={submit} className="space-y-3">
      <input type="hidden" name="id" value={id} />
      <input type="hidden" name="action" value={mode} />
      {mode === "resend" && (
        <p className="text-sm text-muted-foreground">
          Resending can replace the previous temporary password. Confirm with
          the recipient before resending.
        </p>
      )}
      <Button type="submit" disabled={pending} size="action">
        {pending
          ? "Checking account…"
          : mode === "resend"
            ? "Resend invitation"
            : "Recover provisioning"}
      </Button>
      <ProvisioningFeedback state={state} />
    </form>
  );
}
