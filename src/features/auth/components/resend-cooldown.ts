export const RESEND_COOLDOWN_SECONDS = 60;

export function getResendDeadline(now: number) {
  return now + RESEND_COOLDOWN_SECONDS * 1000;
}

export function getResendSecondsRemaining(deadline: number, now: number) {
  return Math.max(0, Math.ceil((deadline - now) / 1000));
}
