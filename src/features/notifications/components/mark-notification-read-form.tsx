"use client";

import { useActionState } from "react";
import { Button } from "@/shared/components/ui/button";
import type { NotificationChange } from "../notification-feed";
import { useNotificationFeed } from "./notification-feed-provider";

const labels = {
  read: ["Mark as read", "Marking as read…"],
  "read-all": ["Mark all as read", "Marking all as read…"],
  dismiss: ["Dismiss", "Dismissing…"],
} as const;

export function NotificationActionForm({
  change,
  compact = false,
}: {
  change: NotificationChange;
  compact?: boolean;
}) {
  const { change: update, isChanging } = useNotificationFeed();
  const [failed, action, pending] = useActionState(
    async () => !(await update(change)),
    false,
  );
  return (
    <form action={action} className="space-y-2">
      <Button
        disabled={pending || isChanging}
        size={compact ? "xs" : "default"}
        type="submit"
        variant={compact ? "ghost" : "outline"}
      >
        {labels[change.type][pending ? 1 : 0]}
      </Button>
      {failed && !pending && (
        <p className="text-destructive text-xs" role="alert">
          Could not update notifications. Try again.
        </p>
      )}
    </form>
  );
}
