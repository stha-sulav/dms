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
});

export type ProfileInput = z.infer<typeof profileSchema>;
