import { z } from "zod";

export const emailSchema = z
  .string({ error: "Enter your email address." })
  .trim()
  .toLowerCase()
  .min(1, "Enter your email address.")
  .max(255, "Use 255 characters or fewer for your email address.")
  .pipe(z.email("Enter a valid email address."));
