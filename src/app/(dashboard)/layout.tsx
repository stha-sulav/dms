import { cookies } from "next/headers";
import { type ReactNode, Suspense } from "react";
import { getPermissionAccess } from "@/features/authorization/server/authorization";
import { ApplicationHeader } from "@/features/navigation/application-header";
import { DesktopSidebar } from "@/features/navigation/desktop-sidebar";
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
import {
  ownedCognitoPhotoKey,
  profilePhotoUrl,
} from "@/features/users/server/profile-photo-display";
import { ApplicationShell } from "@/shared/components/application-shell";

async function AuthenticatedShell({ children }: { children: ReactNode }) {
  const access = await getPermissionAccess("account:view-own");
  const profile =
    access.status === "allowed"
      ? {
          fullName: access.user.fullName,
          email: access.identity.email,
          photoUrl: await profilePhotoUrl(
            access.user.id,
            access.cognitoProfile
              ? ownedCognitoPhotoKey(
                  access.user.id,
                  access.cognitoProfile.picture,
                )
              : access.user.photoObjectKey,
          ),
          role: access.role,
        }
      : undefined;
  const navigation = profile ? getSidebarNavigation(profile.role) : undefined;
  const isPatient = profile?.role === "PATIENT";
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
