import "server-only";

import {
  type ApplicationRole,
  getDashboardPath,
  hasPermission,
  type Permission,
} from "@/features/authorization/role-policy";
import { assignedPatientPaths } from "@/features/care-assignments/assigned-patient-types";
import type { ProfessionalRole } from "@/features/care-assignments/assignment-types";
import { careTeamPath } from "@/features/care-assignments/care-team-types";
import {
  nutritionistDietPlansPath,
  patientDietPlansPath,
} from "@/features/diet-plans/diet-plan-paths";
import {
  educationPath,
  manageEducationPath,
  newArticlePath,
} from "@/features/education/education-paths";
import { mealsPath } from "@/features/meals/meal-fields";
import {
  doctorMedicalNotesPath,
  patientMedicalFeedbackPath,
} from "@/features/medical-notes/medical-note-paths";
import { notificationsPath } from "@/features/notifications/notifications-path";
import {
  doctorPrescriptionsPath,
  patientPrescriptionsPath,
} from "@/features/prescriptions/prescription-paths";
import { myReportsPath } from "@/features/reports/report-path";
import type { SidebarIcon } from "./sidebar-icons";
import type { SidebarRoute } from "./sidebar-route";

type ItemDetails = {
  id: string;
  label: string;
  icon: SidebarIcon;
  breadcrumbLabel?: string;
  descendantLabel?: string;
  collapseDescendantBreadcrumb?: boolean;
};

type NavigationItem = ItemDetails & {
  destination: "dashboard" | (SidebarRoute & { permission: Permission }) | null;
};

export type SidebarNavigation = {
  workspace: string;
  groups: {
    id: string;
    label: string;
    items: (ItemDetails & SidebarRoute)[];
  }[];
};

const workspaces = {
  PATIENT: "Patient workspace",
  DOCTOR: "Doctor workspace",
  NUTRITIONIST: "Nutritionist workspace",
  ADMIN: "Administrator workspace",
} satisfies Record<ApplicationRole, string>;

const allRoles: readonly ApplicationRole[] = [
  "PATIENT",
  "DOCTOR",
  "NUTRITIONIST",
  "ADMIN",
];

const profile: NavigationItem = {
  id: "profile",
  label: "Profile",
  breadcrumbLabel: "Account",
  icon: "user",
  destination: {
    href: "/account",
    match: "exact",
    permission: "account:view-own",
  },
};

const healthProfile: NavigationItem = {
  id: "health-profile",
  label: "Health profile",
  icon: "notes",
  destination: {
    href: "/patient/profile",
    match: "exact",
    related: { href: "/patient/onboarding", label: "Complete health profile" },
    permission: "patient-health-profile:manage-own",
  },
};

function planned(id: string, label: string, icon: SidebarIcon): NavigationItem {
  return { id, label, icon, destination: null };
}

const education: NavigationItem = {
  id: "education",
  label: "Education",
  icon: "book",
  descendantLabel: "Article",
  destination: {
    href: educationPath,
    match: "nested",
    permission: "education:view-published",
  },
};

const notifications: NavigationItem = {
  id: "notifications",
  label: "Notifications",
  icon: "bell",
  destination: {
    href: notificationsPath,
    match: "exact",
    permission: "notifications:access-own",
  },
};
function myPatients(role: ProfessionalRole): NavigationItem {
  return {
    id: "my-patients",
    label: "My Patients",
    descendantLabel: "Patient Overview",
    icon: "users",
    destination: {
      href: assignedPatientPaths[role],
      permission: "patients:view-assigned",
      match: "nested",
    },
  };
}

const navigation: readonly {
  id: string;
  label: string;
  roles: readonly ApplicationRole[];
  items: readonly NavigationItem[];
}[] = [
  {
    id: "overview",
    label: "Overview",
    roles: allRoles,
    items: [
      {
        id: "dashboard",
        label: "Dashboard",
        icon: "dashboard",
        destination: "dashboard",
      },
    ],
  },
  {
    id: "health-tracking",
    label: "Health tracking",
    roles: ["PATIENT"],
    items: [
      {
        id: "blood-glucose",
        label: "Blood Glucose",
        icon: "activity",
        destination: {
          href: "/patient/glucose",
          match: "exact",
          permission: "glucose:manage-own",
        },
      },
      {
        id: "meal-tracking",
        label: "Meal Tracking",
        icon: "utensils",
        destination: {
          href: mealsPath,
          match: "exact",
          permission: "meals:manage-own",
        },
      },
      {
        id: "exercise",
        label: "Exercise",
        icon: "activity",
        destination: {
          href: "/patient/exercise",
          match: "exact",
          permission: "exercise:manage-own",
        },
      },
      {
        id: "my-reports",
        label: "My Reports",
        icon: "chart",
        destination: {
          href: myReportsPath,
          match: "exact",
          permission: "glucose:manage-own",
        },
      },
      planned("medication-adherence", "Medication Adherence", "pill"),
    ],
  },
  {
    id: "my-care",
    label: "My care",
    roles: ["PATIENT"],
    items: [
      {
        id: "care-team",
        label: "My Care Team",
        icon: "users",
        destination: {
          href: careTeamPath,
          permission: "care-team:view-own",
          match: "exact",
        },
      },
      {
        id: "prescriptions",
        label: "Prescriptions",
        icon: "pill",
        destination: {
          href: patientPrescriptionsPath,
          match: "exact",
          permission: "prescriptions:view-own-applicable",
        },
      },
      {
        id: "diet-plans",
        label: "Diet Plans",
        icon: "utensils",
        destination: {
          href: patientDietPlansPath,
          match: "exact",
          permission: "diet-plans:view-own-applicable",
        },
      },
      {
        id: "medical-feedback",
        label: "Medical Feedback",
        icon: "notes",
        destination: {
          href: patientMedicalFeedbackPath,
          match: "exact",
          permission: "medical-feedback:view-own-visible",
        },
      },
    ],
  },
  {
    id: "resources",
    label: "Resources",
    roles: ["PATIENT"],
    items: [education, notifications, profile, healthProfile],
  },
  {
    id: "patient-care",
    label: "Patient care",
    roles: ["DOCTOR"],
    items: [
      myPatients("DOCTOR"),
      planned("health-monitoring", "Health Monitoring", "activity"),
      {
        id: "prescriptions",
        label: "Prescriptions",
        icon: "pill",
        destination: {
          href: doctorPrescriptionsPath,
          match: "nested",
          permission: "prescriptions:manage-assigned",
        },
        descendantLabel: "Patient Prescriptions",
      },
      planned("medication-adherence", "Medication Adherence", "pill"),
      {
        id: "medical-notes",
        label: "Medical Notes",
        icon: "notes",
        descendantLabel: "Patient Medical Notes",
        collapseDescendantBreadcrumb: true,
        destination: {
          href: doctorMedicalNotesPath,
          match: "nested",
          permission: "medical-feedback:provide-assigned",
        },
      },
    ],
  },
  {
    id: "patient-care",
    label: "Patient care",
    roles: ["NUTRITIONIST"],
    items: [
      myPatients("NUTRITIONIST"),
      planned("meal-history", "Meal History", "utensils"),
      planned("nutritional-analysis", "Nutritional Analysis", "chart"),
      {
        id: "diet-plans",
        label: "Diet Plans",
        icon: "utensils",
        descendantLabel: "Patient Diet Plans",
        collapseDescendantBreadcrumb: true,
        destination: {
          href: nutritionistDietPlansPath,
          match: "nested",
          permission: "diet-plans:manage-assigned",
        },
      },
      planned("dietary-recommendations", "Dietary Recommendations", "notes"),
    ],
  },
  {
    id: "management",
    label: "Management",
    roles: ["ADMIN"],
    items: [
      {
        id: "user-management",
        label: "User Management",
        breadcrumbLabel: "User management",
        descendantLabel: "Account details",
        icon: "users",
        destination: {
          href: "/admin/users",
          match: "nested",
          permission: "users:manage",
        },
      },
      {
        id: "care-assignments",
        label: "Care Assignments",
        descendantLabel: "Assignment Details",
        icon: "users",
        destination: {
          href: "/admin/assignments",
          match: "nested",
          related: { href: "/admin/assignments/new", label: "New Assignment" },
          permission: "care-assignments:manage",
        },
      },
      {
        id: "educational-content",
        label: "Educational Content",
        icon: "book",
        descendantLabel: "Edit article",
        destination: {
          href: manageEducationPath,
          match: "nested",
          related: { href: newArticlePath, label: "New article" },
          permission: "education:manage",
        },
      },
      planned("system-statistics", "System Statistics", "chart"),
    ],
  },
  {
    id: "account",
    label: "Resources",
    roles: ["DOCTOR", "NUTRITIONIST", "ADMIN"],
    items: [education, notifications, profile],
  },
];

export function getSidebarNavigation(role: ApplicationRole): SidebarNavigation {
  const groups: SidebarNavigation["groups"] = [];
  for (const group of navigation) {
    if (!group.roles.includes(role)) continue;

    const items: (typeof groups)[number]["items"] = [];
    for (const { destination, ...item } of group.items) {
      if (destination === "dashboard") {
        const href = getDashboardPath(role);
        if (href && hasPermission(role, `dashboard:${role.toLowerCase()}`))
          items.push({ ...item, href, match: "exact" });
      } else if (destination && hasPermission(role, destination.permission)) {
        const { permission: _permission, ...route } = destination;
        items.push({ ...item, ...route });
      }
    }

    if (items.length) groups.push({ id: group.id, label: group.label, items });
  }
  return { workspace: workspaces[role], groups };
}
