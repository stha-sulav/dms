"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { professionalRoles } from "@/db/schema/professional-provisioning";
import { registrationSchema } from "@/features/auth/schemas/registration-schema";
import { hasActionOrigin } from "@/features/auth/server/auth-action-origin";
import { validateAuthForm } from "@/features/auth/server/validate-auth-form";
import { getPermissionAccess } from "@/features/authorization/server/authorization";
import { getProfessionalCognito } from "./cognito-admin";
import {
  advanceProfessionalOperation,
  type ProvisioningAction,
  professionalProvisioningEnabled,
  provisioningAudit,
} from "./professional-provisioning";
import {
  getProfessionalOperation,
  reserveProfessionalOperation,
  withProfessionalClaim,
} from "./professional-provisioning-repository";

const creation = z.strictObject({
  fullName: registrationSchema.shape.fullName.refine(
    (name) => !/\p{Cc}/u.test(name),
    "Enter a full name without control characters.",
  ),
  email: registrationSchema.shape.email,
  role: z.enum(professionalRoles),
});
const recovery = z.strictObject({
  id: z.uuid(),
  action: z.enum(["recover", "resend"]),
});

export type ProvisioningFormState = {
  status: string;
  message?: string;
  id?: string;
  fieldErrors?: Partial<Record<"fullName" | "email" | "role", string[]>>;
};

async function submit(
  action: ProvisioningAction,
  formData: FormData,
): Promise<ProvisioningFormState> {
  let actor: string | null = null;
  let operationId: string | undefined;
  let target: string | null = null;
  const audit = (outcome: string, code?: string, name = action) =>
    provisioningAudit({
      actor,
      operationId,
      target,
      action: name,
      outcome,
      code,
    });
  try {
    if (!(await hasActionOrigin())) {
      audit("denied", "origin");
      return { status: "denied" };
    }
    const access = await getPermissionAccess("users:manage", {
      requireEnabled: true,
    });
    if (access.status !== "allowed" || access.role !== "ADMIN") {
      audit("denied", access.status);
      return {
        status: access.status === "unavailable" ? "unavailable" : "denied",
      };
    }
    actor = access.identity.sub;
    if (!professionalProvisioningEnabled()) {
      audit("denied", "release-disabled");
      return { status: "disabled" };
    }
    const cognito = getProfessionalCognito();
    if (!cognito) return { status: "unavailable" };

    if (action === "create") {
      const parsed = validateAuthForm(creation, formData);
      if (!parsed.success) {
        audit("denied", "invalid-input");
        return { ...parsed.error };
      }
      const { fullName, email, role } = parsed.data;
      const { operation, created } = await reserveProfessionalOperation({
        userPoolId: cognito.pool,
        normalizedEmail: email,
        requestedBy: access.user.id,
        requestedRole: role,
        requestedFullName: fullName,
      });
      operationId = operation.id;
      target = operation.cognitoSub;
      if (!created) {
        const conflicting =
          operation.requestedRole !== role ||
          (operation.requestedFullName !== null &&
            operation.requestedFullName !== fullName);
        audit(
          "duplicate",
          conflicting ? "conflicting-intent" : "existing-operation",
        );
        return {
          status: conflicting ? "conflict" : "duplicate",
          id: operationId,
        };
      }
    } else {
      const parsed = validateAuthForm(recovery, formData);
      if (!parsed.success) {
        audit("denied", "invalid-input");
        return { status: "denied" };
      }
      action = parsed.data.action;
      operationId = parsed.data.id;
    }
    const operation = await getProfessionalOperation(cognito.pool, operationId);
    if (!operation) {
      audit("denied", "operation-missing");
      return { status: "denied" };
    }
    target = operation.cognitoSub;
    audit("attempt", undefined, action);
    if (operation.reviewRequired) return { status: "review", id: operationId };
    const status =
      (await withProfessionalClaim(
        cognito.pool,
        operationId,
        (operation, update, dispatch) =>
          advanceProfessionalOperation({
            operation,
            update,
            dispatch,
            cognito,
            action,
            actor: access.identity.sub,
            authorize: async () => {
              const current = await getPermissionAccess("users:manage", {
                requireEnabled: true,
              });
              return (
                current.status === "allowed" &&
                current.role === "ADMIN" &&
                current.identity.sub === access.identity.sub &&
                current.user.id === access.user.id
              );
            },
          }),
      )) ?? "busy";
    audit(status, undefined, action);
    revalidatePath("/admin/users/new");
    revalidatePath("/admin/users");
    revalidatePath("/admin/users/provisioning");
    revalidatePath(`/admin/users/provisioning/${operationId}`);
    return { status, id: operationId };
  } catch {
    audit("unavailable", "operation-unavailable", action);
    return { status: "unavailable", id: operationId };
  }
}

export async function submitProfessionalCreation(
  _state: ProvisioningFormState,
  formData: FormData,
) {
  return submit("create", formData);
}

export async function submitProfessionalRecovery(
  _state: ProvisioningFormState,
  formData: FormData,
) {
  return submit("recover", formData);
}
