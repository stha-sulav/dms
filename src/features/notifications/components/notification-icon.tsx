import { Bell, UserCheck, UserMinus, UserPlus } from "lucide-react";
import type { NotificationItem } from "../notification-feed";

const icons = {
  onboarding: UserPlus,
  assignment: UserCheck,
  revocation: UserMinus,
};

export function NotificationIcon({ icon }: { icon: NotificationItem["icon"] }) {
  const Icon = icon ? icons[icon] : Bell;
  return <Icon aria-hidden="true" className="size-4" />;
}
