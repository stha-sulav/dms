"use server";

import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { z } from "zod";
import { hasActionOrigin } from "./auth-action-origin";
import { manageProfessionalVerification } from "./professional-email-verification";
import { validateAuthForm } from "./validate-auth-form";

export type VerificationFormState = { status: string };
const request = z.discriminatedUnion("action", [
  z.strictObject({ action: z.literal("send") }),
  z.strictObject({
    action: z.literal("verify"),
    code: z
      .string()
      .trim()
      .regex(/^[0-9]{6}$/),
  }),
]);

export async function submitProfessionalVerification(
  _state: VerificationFormState,
  form: FormData,
): Promise<VerificationFormState> {
  if (!(await hasActionOrigin())) return { status: "denied" };
  const parsed = validateAuthForm(request, form);
  if (!parsed.success) return { status: "invalid-code" };
  const { action } = parsed.data;
  const result = await manageProfessionalVerification(
    await cookies(),
    action,
    action === "verify" ? parsed.data.code : undefined,
  );
  if (result.status === "verified")
    redirect("/login?professionalEmail=verified", "replace");
  return { status: result.status };
}

export async function cancelProfessionalVerification() {
  if (await hasActionOrigin())
    await manageProfessionalVerification(await cookies(), "cancel");
  redirect("/login", "replace");
}
