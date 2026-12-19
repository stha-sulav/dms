"use client";

import { useSyncExternalStore } from "react";

const subscribe = () => () => {};
const formatter = new Intl.DateTimeFormat(undefined, {
  weekday: "long",
  day: "numeric",
  month: "long",
  year: "numeric",
});
const browserToday = () => formatter.format(new Date());
const serverToday = () => null;

/** Today's date in the viewer's locale, rendered only in the browser. */
export function TodayLabel({ className }: { className?: string }) {
  const label = useSyncExternalStore(subscribe, browserToday, serverToday);
  return <span className={className}>{label ?? "\u00a0"}</span>;
}
