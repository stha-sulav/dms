"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect } from "react";
import { useBrowserTimezone } from "./browser-time";
import { Button } from "./ui/button";

export function TodayFilter({
  path,
  timezone,
  page,
  section,
  recentLabel = "Recent",
}: {
  path: string;
  timezone?: string;
  page?: number;
  section?: string;
  recentLabel?: string;
}) {
  const browserTimezone = useBrowserTimezone();
  const router = useRouter();
  const query = new URLSearchParams();
  if (page && page > 1) query.set("page", String(page));
  const anchor = section ? `#${section}` : "";
  const recentHref = `${path}${query.size ? `?${query}` : ""}${anchor}`;
  if (browserTimezone) query.set("today", browserTimezone);
  const todayHref = `${path}?${query}${anchor}`;

  useEffect(() => {
    if (timezone && browserTimezone && timezone !== browserTimezone)
      router.replace(todayHref, { scroll: false });
  }, [browserTimezone, router, todayHref, timezone]);

  return (
    <nav aria-label="History period" className="flex flex-wrap gap-2">
      <Button
        render={
          <Link
            href={recentHref}
            prefetch={false}
            aria-current={!timezone ? "true" : undefined}
          />
        }
        nativeButton={false}
        variant={timezone ? "outline" : "secondary"}
      >
        {recentLabel}
      </Button>
      <Button
        render={
          browserTimezone ? (
            <Link
              href={todayHref}
              prefetch={false}
              aria-current={timezone ? "true" : undefined}
            />
          ) : undefined
        }
        nativeButton={!browserTimezone}
        disabled={!browserTimezone}
        variant={timezone ? "secondary" : "outline"}
      >
        Today
      </Button>
    </nav>
  );
}
