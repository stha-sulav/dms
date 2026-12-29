const delays = [1_500, 3_000, 5_000];
const maxChecks = 12;

export function pollPhotoStatus(
  expiresAt: string,
  check: () => Promise<boolean>,
  onPause: () => void,
) {
  let attempts = 0;
  let stopped = false;
  let timer: ReturnType<typeof setTimeout>;
  const expiry = Date.parse(expiresAt);
  function schedule() {
    const remaining = expiry - Date.now();
    const delay = delays[attempts] ?? 10_000;
    timer = setTimeout(
      async () => {
        attempts++;
        if (!(await check()) || stopped) return;
        if (attempts === maxChecks || Date.now() >= expiry) {
          onPause();
          return;
        }
        schedule();
      },
      Math.max(0, Math.min(remaining, delay)),
    );
  }
  schedule();
  return () => {
    stopped = true;
    clearTimeout(timer);
  };
}
