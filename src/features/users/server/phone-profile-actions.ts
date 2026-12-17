"use server";

import { refresh } from "next/cache";
import { z } from "zod";
import { hasActionOrigin } from "@/features/auth/server/auth-action-origin";
import { getCognitoProfileEditor } from "@/features/auth/server/session";
import { validateAuthForm } from "@/features/auth/server/validate-auth-form";
import { cognitoPhoneEnabled } from "@/server/config/profile-config";
import { reportServerError } from "@/server/report-server-error";
import {
  phonePattern,
  sendCognitoPhoneCode,
  updateCognitoProfile,
  verifyCognitoPhone,
} from "./cognito-profile";
import {
  hasPendingPhoneChange,
  setPendingPhoneChange,
} from "./phone-change-state";

export type PhoneProfileState =
  | { status: "idle" }
  | { status: "error" | "pending" | "saved"; message: string };

const formSchema = z.discriminatedUnion("intent", [
  z.strictObject({
    intent: z.literal("save"),
    phone: z
      .string()
      .trim()
      .max(40)
      .transform((value) => value.replace(/[ ().-]/g, ""))
      .pipe(z.string().regex(phonePattern)),
  }),
  z.strictObject({ intent: z.literal("remove") }),
  z.strictObject({ intent: z.literal("resend") }),
  z.strictObject({
    intent: z.literal("verify"),
    code: z.string().regex(/^\d{6}$/),
  }),
]);

export async function submitPhoneProfile(
  subject: string,
  _previous: PhoneProfileState,
  form: FormData,
): Promise<PhoneProfileState> {
  const unavailable = {
    status: "error",
    message: "Could not update your phone number. Reload and try again.",
  } as const;
  if (!cognitoPhoneEnabled() || !(await hasActionOrigin())) return unavailable;
  const access = await getCognitoProfileEditor(subject);
  if (!access) return unavailable;
  if (access.profile.usesSmsMfa)
    return {
      status: "error",
      message:
        "This account uses SMS MFA. Ask your administrator before changing its phone number.",
    };
  const parsed = validateAuthForm(formSchema, form);
  if (!parsed.success)
    return {
      status: "error",
      message:
        "Enter an international phone number or a six-digit verification code.",
    };
  if (parsed.data.intent === "verify" || parsed.data.intent === "resend") {
    const { phone, phoneVerified } = access.profile;
    const pending = await hasPendingPhoneChange(
      subject,
      phoneVerified ? phone : undefined,
    );
    if (!(phone && !phoneVerified) && !pending) {
      return {
        status: "error",
        message: "Request a code for your phone number before continuing.",
      };
    }
    if (
      parsed.data.intent === "resend" &&
      pending &&
      (!phone || phoneVerified)
    ) {
      return {
        status: "pending",
        message: "Enter the new number again to request another code for it.",
      };
    }
  }

  try {
    switch (parsed.data.intent) {
      case "save": {
        const phone = parsed.data.phone;
        if (phone === access.profile.phone && access.profile.phoneVerified) {
          return {
            status: "saved",
            message: "This phone number is already verified.",
          };
        }
        if (phone === access.profile.phone && !access.profile.phoneVerified) {
          await sendCognitoPhoneCode(access.token);
          await setPendingPhoneChange(subject, phone);
          refresh();
          return {
            status: "pending",
            message: "We sent a new verification code.",
          };
        }
        const result = await updateCognitoProfile(access.token, {
          phone_number: phone,
        });
        if (
          result.CodeDeliveryDetailsList?.some(
            (item) => item.AttributeName === "phone_number",
          )
        ) {
          await setPendingPhoneChange(subject, phone);
          refresh();
          return {
            status: "pending",
            message:
              "We sent a code to the requested number. Enter it to finish the change.",
          };
        }
        refresh();
        return {
          status: "error",
          message:
            "We couldn't confirm that a code was sent. Check your messages before trying again.",
        };
      }
      case "verify":
        await verifyCognitoPhone(access.token, parsed.data.code);
        break;
      case "resend":
        await sendCognitoPhoneCode(access.token);
        return {
          status: "pending",
          message: "We sent a new verification code.",
        };
      case "remove":
        await updateCognitoProfile(access.token, { phone_number: "" });
        break;
    }
    await setPendingPhoneChange(subject);
  } catch (error) {
    reportServerError(`Phone profile ${parsed.data.intent} failed`, error);
    return parsed.data.intent === "verify"
      ? {
          status: "error",
          message:
            "We couldn't verify the code. Check it or request a new one.",
        }
      : unavailable;
  }
  refresh();
  return {
    status: "saved",
    message:
      parsed.data.intent === "remove"
        ? "Phone number removed."
        : "Phone number verified.",
  };
}
