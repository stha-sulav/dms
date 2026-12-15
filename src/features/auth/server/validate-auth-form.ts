import "server-only";

import { z } from "zod";

const invalidForm = {
  status: "error",
  message: "This form could not be submitted. Reload the page and try again.",
} as const;

export function validateAuthForm<T extends Record<string, unknown>>(
  schema: z.ZodType<T>,
  formData: FormData,
) {
  if (!(formData instanceof FormData)) {
    return { success: false, error: invalidForm } as const;
  }

  const fields = new Map<string, FormDataEntryValue>();
  for (const [name, value] of formData) {
    // React and Next.js reserve this prefix for Server Action metadata.
    if (name.startsWith("$ACTION_")) continue;
    if (fields.has(name))
      return { success: false, error: invalidForm } as const;
    fields.set(name, value);
  }

  const parsed = schema.safeParse(Object.fromEntries(fields));
  if (parsed.success) return parsed;

  const { fieldErrors, formErrors } = z.flattenError(parsed.error);
  return {
    success: false,
    error: formErrors.length
      ? invalidForm
      : {
          status: "error" as const,
          message: "Check the highlighted fields and try again.",
          fieldErrors,
        },
  } as const;
}
