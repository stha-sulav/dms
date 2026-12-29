import assert from "node:assert/strict";
import { test } from "node:test";
import { pollPhotoStatus } from "./photo-status-polling";

test("automatic checking waits for the active request before scheduling again", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"] });
  let finishCheck: (again: boolean) => void = () => {};
  const check = t.mock.fn(
    () =>
      new Promise<boolean>((resolve) => {
        finishCheck = resolve;
      }),
  );
  const pause = t.mock.fn();
  pollPhotoStatus(new Date(Date.now() + 120_000).toISOString(), check, pause);
  t.mock.timers.tick(1_500);
  t.mock.timers.tick(30_000);
  assert.equal(check.mock.callCount(), 1);
  finishCheck(true);
  await Promise.resolve();
  t.mock.timers.tick(3_000);
  assert.equal(check.mock.callCount(), 2);
  finishCheck(false);
  await Promise.resolve();
  t.mock.timers.tick(30_000);
  assert.equal(check.mock.callCount(), 2);
  assert.equal(pause.mock.callCount(), 0);
});

test("polling checks a recovered upload at expiry and stops when unmounted", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"] });
  const check = t.mock.fn(async () => true);
  const pause = t.mock.fn();
  pollPhotoStatus(new Date(Date.now() + 500).toISOString(), check, pause);
  t.mock.timers.tick(500);
  await Promise.resolve();
  assert.equal(check.mock.callCount(), 1);
  assert.equal(pause.mock.callCount(), 1);
  const stop = pollPhotoStatus(
    new Date(Date.now() + 10_000).toISOString(),
    check,
    pause,
  );
  stop();
  t.mock.timers.tick(10_000);
  assert.equal(check.mock.callCount(), 1);
});
