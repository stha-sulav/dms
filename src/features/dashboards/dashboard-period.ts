export function lastSevenDays(now: Date) {
  return {
    start: new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000),
    end: now,
  };
}
