import { HeartPulse } from "lucide-react";
import type { ReactNode } from "react";
import { submitLogout } from "@/features/auth/server/session-actions";
import type { ApplicationRole } from "@/features/authorization/role-policy";
import { cn } from "@/shared/lib/utils";
import { UserProfileMenu } from "./user-profile-menu";

const ROLE_LABELS = {
  PATIENT: "Patient",
  DOCTOR: "Doctor",
  NUTRITIONIST: "Nutritionist",
  ADMIN: "Administrator",
} satisfies Record<ApplicationRole, string>;

const initialsSegmenter = new Intl.Segmenter("und", {
  granularity: "grapheme",
});

function getInitials(fullName: string, email: string) {
  const words = fullName.trim().split(/\s+/);
  const first = words[0] || email;
  const last = words.length > 1 ? words.at(-1) : undefined;

  return [first, last]
    .map((word) => {
      if (!word) return "";
      return initialsSegmenter.segment(word).containing(0)?.segment ?? "";
    })
    .join("")
    .toUpperCase();
}

type ApplicationHeaderProps = {
  profile?: { fullName: string; email: string; role: ApplicationRole };
  hasDesktopSidebar?: boolean;
  navigation?: ReactNode;
  breadcrumbs?: ReactNode;
  actions?: ReactNode;
};

export function ApplicationHeader({
  profile,
  hasDesktopSidebar,
  navigation,
  breadcrumbs,
  actions,
}: ApplicationHeaderProps) {
  const displayName = profile?.fullName.trim() || "Signed-in user";

  return (
    <div className="flex min-h-16 min-w-0 items-center gap-2 px-4 py-2 sm:gap-4 sm:px-8">
      {navigation}
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <div
          className={cn(
            "flex min-w-0 items-center gap-2",
            hasDesktopSidebar && "lg:hidden",
          )}
        >
          <span className="grid size-9 shrink-0 place-items-center rounded-lg bg-primary-soft text-primary-soft-foreground">
            <HeartPulse aria-hidden="true" className="size-5" />
          </span>
          <span className="wrap-anywhere font-semibold text-dms-label">
            Diabetes Management System
          </span>
        </div>
        {breadcrumbs}
      </div>
      {actions}
      {profile && (
        <UserProfileMenu
          email={profile.email}
          fullName={displayName}
          initials={getInitials(profile.fullName, profile.email)}
          logoutAction={submitLogout}
          roleLabel={ROLE_LABELS[profile.role]}
        />
      )}
    </div>
  );
}
