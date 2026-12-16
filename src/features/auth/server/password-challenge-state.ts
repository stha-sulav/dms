import "server-only";

import { randomBytes } from "node:crypto";
import { io } from "next/cache";
import { cookies } from "next/headers";
import type { PasswordChallenge } from "./cognito-authentication";
import { cookieName, cookieOptions, epochSeconds } from "./session-cookies";

type CookieStore = Awaited<ReturnType<typeof cookies>>;
type PendingChallenge = PasswordChallenge & {
  formKey: string;
  timer: ReturnType<typeof setTimeout>;
};

const MAX_PENDING_CHALLENGES = 1024;
const keyPattern = /^[A-Za-z0-9_-]{43}$/;
const globalState = globalThis as typeof globalThis & {
  dmsPasswordChallenges?: Map<string, PendingChallenge>;
};
globalState.dmsPasswordChallenges ??= new Map();
const pending = globalState.dmsPasswordChallenges;

function remove(handle: string, challenge: PendingChallenge) {
  pending.delete(handle);
  clearTimeout(challenge.timer);
}

function read(store: CookieStore) {
  const handle = store.get(cookieName("password-challenge"))?.value;
  if (!handle || !keyPattern.test(handle)) return;
  const challenge = pending.get(handle);
  if (!challenge) return;
  if (
    challenge.expiresAt <= epochSeconds() ||
    typeof challenge.requiresFullName !== "boolean" ||
    typeof challenge.hasUnsupportedRequiredAttributes !== "boolean"
  ) {
    remove(handle, challenge);
    return;
  }
  return { handle, challenge };
}

export function beginPasswordChallenge(
  store: CookieStore,
  challenge: PasswordChallenge,
) {
  const remaining = challenge.expiresAt - epochSeconds();
  if (remaining <= 0 || pending.size >= MAX_PENDING_CHALLENGES) return false;
  const handle = randomBytes(32).toString("base64url");
  const formKey = randomBytes(32).toString("base64url");
  try {
    store.set(
      cookieName("password-challenge"),
      handle,
      cookieOptions(challenge.expiresAt),
    );
  } catch {
    return false;
  }
  const timer = setTimeout(() => pending.delete(handle), remaining * 1000);
  timer.unref();
  pending.set(handle, { ...challenge, formKey, timer });
  return true;
}

export async function getPasswordChallengeForm() {
  await io();
  const entry = read(await cookies());
  if (!entry) return;
  const { email, formKey, requiresFullName, hasUnsupportedRequiredAttributes } =
    entry.challenge;
  return { email, formKey, requiresFullName, hasUnsupportedRequiredAttributes };
}

export function readPasswordChallengeForForm(
  store: CookieStore,
  formKey: string,
) {
  const entry = read(store);
  if (entry?.challenge.formKey === formKey) return entry.challenge;
}

export function discardPasswordChallenge(store: CookieStore) {
  const entry = read(store);
  if (entry) remove(entry.handle, entry.challenge);
  try {
    if (store.get(cookieName("password-challenge")))
      store.set(cookieName("password-challenge"), "", cookieOptions(0));
  } catch {
    // The handle has already been invalidated on the server.
  }
}

export function consumePasswordChallenge(store: CookieStore, formKey: string) {
  const entry = read(store);
  if (entry?.challenge.formKey !== formKey) return;
  discardPasswordChallenge(store);
  return entry.challenge;
}
