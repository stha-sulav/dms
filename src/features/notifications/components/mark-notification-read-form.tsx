"use client";

import { useActionState } from "react";
import { Button } from "@/shared/components/ui/button";
import { markNotificationRead } from "../server/notification-actions";

export function MarkNotificationReadForm({ id }: { id: string }) {
  const [result, action, pending] = useActionState(markNotificationRead, {
    message: "",
  });
  return (
    <form action={action} className="space-y-2">
      <input name="id" type="hidden" value={id} />
      <Button disabled={pending} type="submit" variant="outline">
        {pending ? "Marking as read…" : "Mark as read"}
      </Button>
      {result.message && (
        <p className="text-sm text-destructive" role="alert">
          {result.message}
        </p>
      )}
    </form>
  );
}
