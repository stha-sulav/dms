"use client";

import { useActionState } from "react";
import { Button } from "@/shared/components/ui/button";
import { Input } from "@/shared/components/ui/input";
import {
  cancelProfessionalVerification,
  submitProfessionalVerification,
} from "../server/professional-verification-actions";

const messages: Record<string, string> = {
  sent: "Cognito accepted the code request. Check your inbox.",
  cooldown:
    "Wait before trying again. You can request another code after 60 seconds.",
  "invalid-code": "Enter the six-digit code from your email.",
  "expired-code": "That code expired. Request a new code.",
  expired:
    "This verification session expired. Return to sign-in to start again.",
  denied:
    "Your account could not be verified. Return to sign-in or contact your administrator.",
  unconfirmed:
    "Cognito could not confirm the request. Check your inbox before requesting another code.",
  unavailable: "Verification is temporarily unavailable. Try again shortly.",
};

export function ProfessionalVerificationForm({
  hasRequestedCode,
}: {
  hasRequestedCode: boolean;
}) {
  const [send, requestCode, sending] = useActionState(
    submitProfessionalVerification,
    { status: "idle" },
  );
  const [verify, verifyCode, verifying] = useActionState(
    submitProfessionalVerification,
    { status: "idle" },
  );
  const pending = sending || verifying;
  return (
    <div className="mt-5 space-y-4">
      <form action={requestCode}>
        <input type="hidden" name="action" value="send" />
        <Button
          type="submit"
          variant="outline"
          size="action"
          disabled={pending}
        >
          {sending
            ? "Requesting code…"
            : hasRequestedCode || send.status === "sent"
              ? "Resend code"
              : "Send code"}
        </Button>
        {send.status !== "idle" && (
          <output className="mt-2 block text-sm">
            {messages[send.status]}
          </output>
        )}
      </form>
      <form action={verifyCode} className="space-y-3">
        <input type="hidden" name="action" value="verify" />
        <div className="space-y-1.5">
          <label htmlFor="professional-email-code" className="text-dms-label">
            Verification code
          </label>
          <Input
            id="professional-email-code"
            name="code"
            required
            inputMode="numeric"
            autoComplete="one-time-code"
            maxLength={6}
            pattern="[0-9]{6}"
            aria-invalid={
              verify.status === "invalid-code" ||
              verify.status === "expired-code"
            }
          />
        </div>
        <Button type="submit" size="action" disabled={pending}>
          {verifying ? "Verifying…" : "Verify email"}
        </Button>
        {verify.status !== "idle" && (
          <output className="block text-sm">{messages[verify.status]}</output>
        )}
      </form>
      <form action={cancelProfessionalVerification}>
        <Button type="submit" size="action" variant="ghost">
          Cancel and return to sign-in
        </Button>
      </form>
    </div>
  );
}
