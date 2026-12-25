"use client";

import { useRouter } from "next/navigation";
import { useTransition } from "react";
import { Button } from "@/shared/components/ui/button";

export function RefreshReportsButton({ retry = false }: { retry?: boolean }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();

  return (
    <Button
      disabled={pending}
      onClick={() => startTransition(() => router.refresh())}
      type="button"
      variant="outline"
    >
      {pending ? "Refreshing…" : retry ? "Try again" : "Refresh reports"}
    </Button>
  );
}
