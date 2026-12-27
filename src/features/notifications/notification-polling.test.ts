import assert from "node:assert/strict";
import { test } from "node:test";
import { startNotificationPolling } from "./notification-polling";

test("notification polling runs every five seconds and refreshes on open, focus and visibility", async () => {
  const tab = Object.assign(new EventTarget(), {
    visibilityState: "visible" as DocumentVisibilityState,
  });
  let tick: () => void = () => assert.fail("Missing polling interval");
  let cleared = false;
  const browser = Object.assign(new EventTarget(), {
    setInterval(callback: () => void, delay: number) {
      assert.equal(delay, 5_000);
      tick = callback;
      return 1;
    },
    clearInterval(id: number) {
      assert.equal(id, 1);
      cleared = true;
    },
  });

  const loaded: AbortSignal[] = [];
  const pending = Promise.withResolvers<void>();
  const poll = startNotificationPolling(
    async (signal) => {
      loaded.push(signal);
      if (loaded.length === 1) await pending.promise;
    },
    tab,
    browser,
  );

  tick();
  tick();
  browser.dispatchEvent(new Event("focus"));
  poll.refresh();
  assert.equal(loaded.length, 1, "Requests do not overlap");
  poll.refreshAfterActive();
  pending.resolve();
  await new Promise(setImmediate);
  assert.equal(
    loaded.length,
    2,
    "A mutation can request a fresh read after the active one",
  );
  poll.refresh();
  await new Promise(setImmediate);
  assert.equal(loaded.length, 3, "Opening the panel refreshes immediately");
  browser.dispatchEvent(new Event("focus"));
  await new Promise(setImmediate);
  assert.equal(loaded.length, 4, "Regaining focus refreshes immediately");

  tab.visibilityState = "hidden";
  tab.dispatchEvent(new Event("visibilitychange"));
  browser.dispatchEvent(new Event("focus"));
  tick();
  assert.equal(loaded.length, 4);

  tab.visibilityState = "visible";
  tab.dispatchEvent(new Event("visibilitychange"));
  await new Promise(setImmediate);
  assert.equal(loaded.length, 5);
  tick();
  await new Promise(setImmediate);
  assert.equal(loaded.length, 6);
  poll.stop();
  assert.ok(cleared);
  assert.ok(loaded.every((signal) => signal.aborted));
  browser.dispatchEvent(new Event("focus"));
  assert.equal(loaded.length, 6);
});
