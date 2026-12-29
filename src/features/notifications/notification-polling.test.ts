import assert from "node:assert/strict";
import { test } from "node:test";
import { startNotificationPolling } from "./notification-polling";

test("visible notification polling runs every three seconds and prioritizes bell and visibility refreshes", async () => {
  const tab = Object.assign(new EventTarget(), {
    visibilityState: "visible" as DocumentVisibilityState,
  });
  let tick: () => void = () => assert.fail("Missing polling interval");
  let timers = 0;
  let clears = 0;
  const browser = Object.assign(new EventTarget(), {
    setInterval(callback: () => void, delay: number) {
      assert.equal(delay, 3_000);
      tick = callback;
      return ++timers;
    },
    clearInterval(id: number) {
      assert.equal(id, timers);
      clears++;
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
  browser.dispatchEvent(new Event("focus"));
  poll.refresh();
  poll.refresh();
  assert.equal(loaded.length, 1, "Requests do not overlap");
  pending.resolve();
  await new Promise(setImmediate);
  assert.equal(
    loaded.length,
    2,
    "Bell opens during an active request coalesce into one follow-up",
  );
  poll.refresh();
  await new Promise(setImmediate);
  assert.equal(loaded.length, 3, "Opening the panel refreshes immediately");
  browser.dispatchEvent(new Event("focus"));
  await new Promise(setImmediate);
  assert.equal(loaded.length, 4, "Regaining focus refreshes immediately");

  tab.visibilityState = "hidden";
  tab.dispatchEvent(new Event("visibilitychange"));
  assert.equal(clears, 1, "Hidden tabs clear the timer");
  browser.dispatchEvent(new Event("focus"));
  tick();
  assert.equal(loaded.length, 4);

  tab.visibilityState = "visible";
  tab.dispatchEvent(new Event("visibilitychange"));
  assert.equal(timers, 2, "Visible tabs restart the timer");
  await new Promise(setImmediate);
  assert.equal(loaded.length, 5);
  tick();
  await new Promise(setImmediate);
  assert.equal(loaded.length, 6);
  poll.stop();
  assert.equal(clears, 2);
  assert.ok(loaded.every((signal) => signal.aborted));
  browser.dispatchEvent(new Event("focus"));
  assert.equal(loaded.length, 6);
});

test("visibility return queues a refresh when a request is still running", async () => {
  const tab = Object.assign(new EventTarget(), {
    visibilityState: "hidden" as DocumentVisibilityState,
  });
  let timers = 0;
  const browser = Object.assign(new EventTarget(), {
    setInterval() {
      return ++timers;
    },
    clearInterval() {},
  });
  const pending = Promise.withResolvers<void>();
  let reads = 0;
  const poll = startNotificationPolling(
    async () => {
      if (++reads === 1) await pending.promise;
    },
    tab,
    browser,
  );
  assert.equal(timers, 0);
  assert.equal(reads, 0);
  for (const state of ["visible", "hidden", "visible"] as const) {
    tab.visibilityState = state;
    tab.dispatchEvent(new Event("visibilitychange"));
  }
  assert.equal(reads, 1);
  pending.resolve();
  await new Promise(setImmediate);
  assert.equal(reads, 2);
  poll.stop();
});
