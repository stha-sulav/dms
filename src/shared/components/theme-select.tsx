"use client";

import { useTheme } from "next-themes";
import { useEffect, useId, useState } from "react";
import { Label } from "@/shared/components/ui/label";

export function ThemeSelect() {
  const { theme, setTheme } = useTheme();
  const [mounted, setMounted] = useState(false);
  const id = useId();

  useEffect(() => {
    setMounted(true);
  }, []);

  return (
    <div className="flex flex-wrap items-center gap-3">
      <Label htmlFor={id}>Appearance</Label>
      <select
        className="min-h-11 min-w-28 rounded-lg border border-input bg-card px-3 text-dms-label text-card-foreground disabled:opacity-50"
        disabled={!mounted}
        id={id}
        onChange={(event) => setTheme(event.currentTarget.value)}
        value={mounted ? (theme ?? "") : ""}
      >
        <option value="" disabled hidden>
          Choose theme
        </option>
        <option value="light">Light</option>
        <option value="dark">Dark</option>
        <option value="system">System</option>
      </select>
    </div>
  );
}
