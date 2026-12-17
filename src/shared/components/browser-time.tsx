"use client";

import { useSyncExternalStore } from "react";
import {
  getBrowserTimezone,
  patientDateTimeFormat,
} from "@/shared/lib/patient-date-time";

const subscribe = () => () => {};
const serverTimezone = () => null;

export function useBrowserTimezone() {
  return useSyncExternalStore(subscribe, getBrowserTimezone, serverTimezone);
}

export function useBrowserTimeLabel(instant: string) {
  const zone = useBrowserTimezone();
  return zone ? patientDateTimeFormat(zone).format(new Date(instant)) : null;
}

export function BrowserTime({ instant }: { instant: string }) {
  const label = useBrowserTimeLabel(instant);
  return <time dateTime={instant}>{label ?? "…"}</time>;
}
