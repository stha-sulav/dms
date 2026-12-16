import { z } from "zod";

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
  timezone: z
    .string({ error: "Enter a time zone." })
    .trim()
    .min(1, "Enter a time zone.")
    .max(100, "Use 100 characters or fewer for your time zone.")
    .refine((timezone) => {
      if (!/^[a-z][a-z0-9_+/-]*$/i.test(timezone)) return false;
      try {
        new Intl.DateTimeFormat("en", { timeZone: timezone });
        return true;
      } catch {
        return false;
      }
    }, "Enter a named time zone such as UTC or Asia/Kathmandu."),
});

export type ProfileInput = z.infer<typeof profileSchema>;
