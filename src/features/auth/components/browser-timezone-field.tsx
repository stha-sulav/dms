"use client";

import { useBrowserTimezone } from "@/shared/components/browser-time";

export function BrowserTimezoneField() {
  const timezone = useBrowserTimezone();
  return <input type="hidden" name="browserTimezone" value={timezone ?? ""} />;
}
