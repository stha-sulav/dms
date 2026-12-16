export function provisioningLabel(operation: {
  stage: string;
  reviewRequired: Date | null;
  pendingWrite: string | null;
}) {
  if (operation.reviewRequired) return "Owner review required";
  if (operation.pendingWrite === "invite") return "Invitation outcome unknown";
  return (
    provisioningStageLabels[operation.stage] ??
    "Provisioning status unavailable"
  );
}

export const provisioningStageLabels: Record<string, string> = {
  RESERVED: "Provisioning pending",
  ACCOUNT_CREATED: "Account created",
  GROUP_ASSIGNED: "Role assigned",
  READY_TO_INVITE: "Ready to invite",
  INVITATION_ACCEPTED: "Invitation request accepted",
};
