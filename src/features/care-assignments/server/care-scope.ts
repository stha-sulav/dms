import "server-only";

import type { CareScope, ProfessionalRole } from "../assignment-types";

export function getProviderCareScope(role: ProfessionalRole): CareScope;
export function getProviderCareScope(role: unknown): CareScope | undefined;
export function getProviderCareScope(role: unknown): CareScope | undefined {
  if (role === "DOCTOR") return "MEDICAL";
  if (role === "NUTRITIONIST") return "NUTRITION";
  return undefined;
}
