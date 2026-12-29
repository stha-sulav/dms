export type NotificationItem = {
  id: string;
  title: string;
  message: string;
  href?: `/${string}`;
  icon?: "onboarding" | "assignment" | "revocation";
  createdAt: string;
  unread: boolean;
};

export type NotificationPage = {
  page: number;
  items: NotificationItem[];
  hasNext: boolean;
};

export type NotificationFeed = {
  items: NotificationItem[];
  unreadCount: number;
  inbox?: NotificationPage;
};

export type NotificationChange =
  | { type: "read"; id: string }
  | { type: "read-all" }
  | { type: "dismiss"; id: string };
