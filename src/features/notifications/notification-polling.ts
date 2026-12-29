const REFRESH_INTERVAL_MS = 3_000;

export function startNotificationPolling(
  load: (signal: AbortSignal) => Promise<void>,
  tab: Pick<
    Document,
    "visibilityState" | "addEventListener" | "removeEventListener"
  >,
  browser: Pick<
    Window,
    "addEventListener" | "removeEventListener" | "setInterval" | "clearInterval"
  >,
) {
  const lifetime = new AbortController();
  let active = false;
  let queued = false;
  let timer: number | undefined;

  async function run(priority: boolean) {
    if (lifetime.signal.aborted || tab.visibilityState !== "visible") return;
    if (active) {
      queued ||= priority;
      return;
    }
    active = true;
    try {
      await load(lifetime.signal);
    } finally {
      active = false;
      if (queued) {
        queued = false;
        void run(false);
      }
    }
  }

  const refresh = () => void run(true);
  const poll = () => void run(false);
  function stopTimer() {
    if (timer === undefined) return;
    browser.clearInterval(timer);
    timer = undefined;
  }
  function startTimer() {
    if (timer === undefined && tab.visibilityState === "visible")
      timer = browser.setInterval(poll, REFRESH_INTERVAL_MS);
  }
  const visibilityChanged = () => {
    if (tab.visibilityState === "visible") {
      refresh();
      startTimer();
    } else {
      queued = false;
      stopTimer();
    }
  };
  startTimer();
  browser.addEventListener("focus", poll);
  tab.addEventListener("visibilitychange", visibilityChanged);

  return {
    refresh,
    stop() {
      lifetime.abort();
      stopTimer();
      browser.removeEventListener("focus", poll);
      tab.removeEventListener("visibilitychange", visibilityChanged);
    },
  };
}
