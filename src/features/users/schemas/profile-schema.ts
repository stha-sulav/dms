import { z } from "zod";
import { validNamedTimezone } from "@/shared/lib/patient-date-time";

export const profileSchema = z.strictObject({
  fullName: z
    .string({ error: "Enter your full name." })
    .refine(
      (name) => !/\p{Cc}/u.test(name),
      "Enter a full name without control characters.",
    )
    .transform((name) => name.trim())
    .refine(
      (name) => /[^\p{White_Space}\p{Cf}]/u.test(name),
      "Enter your full name.",
    )
    .refine(
      (name) => Array.from(name).length <= 150,
      "Use 150 characters or fewer for your full name.",
    ),
});

export type ProfileInput = z.infer<typeof profileSchema>;

export function cognitoProfileSchema(today: string) {
  return profileSchema.extend({
    dateOfBirth: z
      .union([
        z.literal(""),
        z.iso
          .date()
          .refine(
            (date) => !date.startsWith("0000") && date <= today,
            "Enter a date of birth on or before today.",
          ),
      ])
      .optional(),
    timezone: z
      .string()
      .trim()
      .refine(
        (zone) => !zone || Boolean(validNamedTimezone(zone)),
        "Enter an IANA time zone, such as Asia/Kathmandu.",
      )
      .optional(),
  });
}
