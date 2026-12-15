import {
  Activity,
  Bell,
  BookOpen,
  ChartNoAxesColumn,
  ClipboardList,
  LayoutDashboard,
  Pill,
  UserRound,
  UsersRound,
  Utensils,
} from "lucide-react";

export const sidebarIcons = {
  activity: Activity,
  bell: Bell,
  book: BookOpen,
  chart: ChartNoAxesColumn,
  dashboard: LayoutDashboard,
  notes: ClipboardList,
  pill: Pill,
  user: UserRound,
  users: UsersRound,
  utensils: Utensils,
};

export type SidebarIcon = keyof typeof sidebarIcons;
