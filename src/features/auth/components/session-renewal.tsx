"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { renewSessionAction } from "@/features/auth/server/session-actions";
import { Button } from "@/shared/components/ui/button";

export function SessionRenewal() {
  const started = useRef(false);
  const [status, setStatus] = useState<
    "pending" | "unavailable" | "authenticated" | "denied"
  >("pending");
  const renew = useCallback(async () => {
    setStatus("pending");
    try {
      setStatus(await renewSessionAction());
    } catch {
      setStatus("unavailable");
    }
  }, []);

  useEffect(() => {
    if (started.current) return;
    started.current = true;
    void renew();
  }, [renew]);

  return (
    <>
      <output className="mt-2 block text-sm text-muted-foreground">
        {status === "pending" && "Restoring your session…"}
        {status === "unavailable" &&
          "Your session could not be restored. Try again or sign out."}
        {status === "denied" &&
          "Your account cannot access the application. Contact your account administrator for help."}
        {status === "authenticated" &&
          "Your session was renewed. Reload this page if it does not update."}
      </output>
      {status === "unavailable" && (
        <Button className="mt-4" onClick={renew} size="action" type="button">
          Try again
        </Button>
      )}
    </>
  );
}
