import type { ApplicationRole } from "@/features/authorization/role-policy";

export const DIRECTORY_BATCH_SIZE = 20;

export type DirectoryFilters = {
  search: string;
  role: ApplicationRole | "all" | "issues";
  enabled: "all" | "enabled" | "suspended";
};

export const initialFilters: DirectoryFilters = {
  search: "",
  role: "all",
  enabled: "all",
};

export type AccountRole =
  | ApplicationRole
  | "missing"
  | "conflicting"
  | "unavailable";
export type AccountEnablement = "enabled" | "suspended" | "unavailable";
export type ManageableEnablement = Exclude<AccountEnablement, "unavailable">;
export type AccountAccessOperation = "suspend" | "restore";
export type AccountAccessControl =
  | { status: "eligible"; enabled: ManageableEnablement; expectedState: string }
  | { status: "self" | "admin" | "role-issue" | "unavailable" };
export type AccountAccessOutcome =
  | { status: "success" | "no-op"; enabled: ManageableEnablement }
  | {
      status:
        | "denied"
        | "invalid-reference"
        | "stale"
        | "busy"
        | "unavailable"
        | "failed"
        | "unconfirmed";
    };
export type AccountAccessResult = AccountAccessOutcome & {
  operationId: string;
};
export type AccountConfirmation =
  | "CONFIRMED"
  | "UNCONFIRMED"
  | "FORCE_CHANGE_PASSWORD"
  | "RESET_REQUIRED"
  | "EXTERNAL_PROVIDER"
  | "ARCHIVED"
  | "COMPROMISED"
  | "UNKNOWN";

export type DirectoryAccount = {
  name: string | null;
  email: string | null;
  photoUrl?: string;
  role: AccountRole;
  enabled: AccountEnablement;
  confirmation: AccountConfirmation;
  emailVerification: "verified" | "unverified" | "unknown";
  provisioning?: { id: string; label: string };
  createdAt: string | null;
  profile: "present" | "missing" | "unavailable";
  onboarding:
    | "complete"
    | "pending"
    | "profile-missing"
    | "unavailable"
    | "not-applicable";
  reference: string | null;
};

export type DirectoryResult =
  | { status: "ready"; rows: DirectoryAccount[]; next: string | null }
  | {
      status: "unavailable";
      reason: "accounts" | "profiles" | "roles";
      incident?: string;
    }
  | { status: "invalid-cursor" };
