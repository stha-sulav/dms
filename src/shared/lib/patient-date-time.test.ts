import assert from "node:assert/strict";
import { test } from "node:test";
import { todayInTimezone } from "./patient-date-time";

test("Today follows the local calendar across UTC midnight", () => {
  const day = todayInTimezone(
    "Asia/Kathmandu",
    new Date("2026-12-20T18:15:00Z"),
  );
  assert.deepEqual(day?.range, {
    start: new Date("2026-12-20T18:15:00Z"),
    end: new Date("2026-12-21T18:15:00Z"),
  });
});

test("Today computes each midnight independently across clock changes", () => {
  for (const [zone, instant, start, end] of [
    [
      "America/New_York",
      "2026-03-08T12:00:00Z",
      "2026-03-08T05:00:00Z",
      "2026-03-09T04:00:00Z",
    ],
    [
      "America/New_York",
      "2026-11-01T12:00:00Z",
      "2026-11-01T04:00:00Z",
      "2026-11-02T05:00:00Z",
    ],
    [
      "America/Sao_Paulo",
      "2018-11-04T12:00:00Z",
      "2018-11-04T03:00:00Z",
      "2018-11-05T02:00:00Z",
    ],
  ]) {
    assert.deepEqual(todayInTimezone(zone, new Date(instant))?.range, {
      start: new Date(start),
      end: new Date(end),
    });
  }
});

test("Today rejects invalid, fixed-offset, and repeated query values", () => {
  for (const value of ["Not/AZone", "+08:00", ["UTC"], undefined]) {
    assert.equal(todayInTimezone(value), undefined);
  }
});
