import "server-only";

import { getPermissionAccess } from "@/features/authorization/server/authorization";

export function getAssignmentAdminAccess() {
  return getPermissionAccess("care-assignments:manage", {
    requireEnabled: true,
    requireVerifiedEmail: true,
  });
}
