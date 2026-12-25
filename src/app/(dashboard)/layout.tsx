import { cookies } from "next/headers";
import { type ReactNode, Suspense } from "react";
import { getPermissionAccess } from "@/features/authorization/server/authorization";
import { ApplicationHeader } from "@/features/navigation/application-header";
import { DesktopSidebar } from "@/features/navigation/desktop-sidebar";
import {
  HeaderNotifications,
  type HeaderNotificationsState,
} from "@/features/navigation/header-notifications-link";
import {
  PatientBottomNavigation,
  WorkspaceMobileNavigation,
} from "@/features/navigation/mobile-navigation";
import { NavigationBreadcrumbs } from "@/features/navigation/navigation-breadcrumbs";
import { getSidebarNavigation } from "@/features/navigation/sidebar-navigation";
import {
  isSidebarExpanded,
  SIDEBAR_PREFERENCE_COOKIE,
} from "@/features/navigation/sidebar-preference";
import { notificationPreview } from "@/features/notifications/notification-previews";
import { readMyNotifications } from "@/features/notifications/server/notification-repository";
import {
  accountPhotoDisplay,
  ownedCognitoPhotoKey,
} from "@/features/users/server/profile-photo-display";
import { reportServerError } from "@/server/report-server-error";
import { ApplicationShell } from "@/shared/components/application-shell";

const HEADER_NOTIFICATION_LIMIT = 5;

async function readHeaderNotifications(): Promise<HeaderNotificationsState> {
  try {
    const result = await readMyNotifications(1);
    if (result.status !== "ready") return { status: "unavailable" };
    return {
      status: "ready",
      items: result.rows
        .slice(0, HEADER_NOTIFICATION_LIMIT)
        .map(({ id, type, createdAt, readAt, deduplicationKey }) => ({
          id,
          ...notificationPreview(type, deduplicationKey),
          createdAt: createdAt.toISOString(),
          unread: !readAt,
        })),
    };
  } catch (error) {
    reportServerError("Load header notifications failed", error);
    return { status: "unavailable" };
  }
}

async function AuthenticatedShell({ children }: { children: ReactNode }) {
  const access = await getPermissionAccess("account:view-own");
  const profile =
    access.status === "allowed"
      ? {
          fullName: access.user.fullName,
          email: access.identity.email,
          photoUrl: (
            await accountPhotoDisplay(
              access.user.id,
              access.cognitoProfile
                ? ownedCognitoPhotoKey(
                    access.user.id,
                    access.cognitoProfile.picture,
                  )
                : access.user.photoObjectKey,
            )
          ).url,
          role: access.role,
        }
      : undefined;
  const navigation = profile ? getSidebarNavigation(profile.role) : undefined;
  const isPatient = profile?.role === "PATIENT";
  const notifications = navigation?.groups
    .flatMap(({ items }) => items)
    .find(({ id }) => id === "notifications");
  const notificationState = notifications
    ? await readHeaderNotifications()
    : undefined;
  const sidebar = navigation ? (
    <DesktopSidebar
      initiallyExpanded={isSidebarExpanded(
        (await cookies()).get(SIDEBAR_PREFERENCE_COOKIE)?.value,
      )}
      navigation={navigation}
    />
  ) : undefined;

  return (
    <ApplicationShell
      bottomNavigation={
        navigation && isPatient ? (
          <PatientBottomNavigation navigation={navigation} />
        ) : undefined
      }
      header={
        <ApplicationHeader
          actions={
            notifications &&
            notificationState && (
              <HeaderNotifications
                href={notifications.href}
                state={notificationState}
              />
            )
          }
          breadcrumbs={
            navigation && <NavigationBreadcrumbs navigation={navigation} />
          }
          hasDesktopSidebar={Boolean(sidebar)}
          navigation={
            navigation && !isPatient ? (
              <WorkspaceMobileNavigation navigation={navigation} />
            ) : undefined
          }
          profile={profile}
        />
      }
      sidebar={sidebar}
    >
      {children}
    </ApplicationShell>
  );
}

export default function DashboardLayout({ children }: { children: ReactNode }) {
  return (
    <Suspense
      fallback={
        <ApplicationShell header={<ApplicationHeader />}>
          <output className="block text-sm text-muted-foreground">
            Checking your session…
          </output>
        </ApplicationShell>
      }
    >
      <AuthenticatedShell>{children}</AuthenticatedShell>
    </Suspense>
  );
}
