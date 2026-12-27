const REFRESH_INTERVAL_MS = 5_000;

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

  const refresh = () => void run(false);
  const timer = browser.setInterval(() => void run(false), REFRESH_INTERVAL_MS);
  browser.addEventListener("focus", refresh);
  tab.addEventListener("visibilitychange", refresh);

  return {
    refresh,
    refreshAfterActive: () => void run(true),
    stop() {
      lifetime.abort();
      browser.clearInterval(timer);
      browser.removeEventListener("focus", refresh);
      tab.removeEventListener("visibilitychange", refresh);
    },
  };
}
