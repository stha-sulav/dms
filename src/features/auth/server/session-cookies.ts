import "server-only";

import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import type { cookies } from "next/headers";
import { z } from "zod";
import type { VerifiedTokens } from "@/server/auth/cognito-tokens";
import type { SessionTokens } from "./cognito-authentication";

type CookieStore = Awaited<ReturnType<typeof cookies>>;
type CookieName = "access" | "id" | "refresh" | "session";

const COOKIE_NAMES: CookieName[] = ["access", "id", "refresh", "session"];
const MAX_COOKIE_VALUE_BYTES = 3800;
const MAX_AUTH_HEADER_BYTES = 6000;
const MAX_SHORT_TOKEN_AGE = 3600;
export const REFRESH_LIFETIME = 7 * 24 * 60 * 60;

const digestSchema = z.string().regex(/^[A-Za-z0-9_-]{43}$/);
const metadataSchema = z.strictObject({
  sub: z.string().min(1).max(255),
  refreshExpiresAt: z.int().positive(),
  access: digestSchema,
  id: digestSchema,
  refresh: digestSchema,
});

export function cookieName(
  name: CookieName | "password-challenge" | "professional-verification",
) {
  const prefix = process.env.NODE_ENV === "production" ? "__Host-" : "";
  return `${prefix}dms-${name}`;
}

export function cookieOptions(expiresAt: number) {
  return {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
    expires: new Date(expiresAt * 1000),
  } as const;
}

function digest(token: string) {
  return createHash("sha256").update(token).digest("base64url");
}

function sign(payload: string, key: Buffer) {
  return createHmac("sha256", key)
    .update(`dms-session-v1.${payload}`)
    .digest("base64url");
}

export function epochSeconds() {
  return Math.floor(Date.now() / 1000);
}

export function readSessionCookies(store: Pick<CookieStore, "get">) {
  return {
    access: store.get(cookieName("access"))?.value,
    id: store.get(cookieName("id"))?.value,
    refresh: store.get(cookieName("refresh"))?.value,
    session: store.get(cookieName("session"))?.value,
  };
}

export function readSessionMetadata(
  { access, id, refresh, session }: ReturnType<typeof readSessionCookies>,
  key: Buffer,
) {
  if (!refresh || !session || session.length > MAX_COOKIE_VALUE_BYTES)
    return null;
  const [payload, signature, extra] = session.split(".");
  if (
    !payload ||
    !digestSchema.safeParse(signature).success ||
    extra !== undefined
  )
    return null;
  if (!timingSafeEqual(Buffer.from(signature), Buffer.from(sign(payload, key))))
    return null;

  try {
    const parsed = metadataSchema.safeParse(
      JSON.parse(Buffer.from(payload, "base64url").toString("utf8")),
    );
    if (!parsed.success) return null;
    const metadata = parsed.data;
    const now = epochSeconds();
    if (
      metadata.refreshExpiresAt <= now ||
      metadata.refreshExpiresAt > now + REFRESH_LIFETIME ||
      metadata.refresh !== digest(refresh) ||
      (access !== undefined && metadata.access !== digest(access)) ||
      (id !== undefined && metadata.id !== digest(id))
    )
      return null;
    return metadata;
  } catch {
    return null;
  }
}

export function setSessionCookies(
  store: Pick<CookieStore, "set">,
  tokens: SessionTokens,
  verified: Pick<
    VerifiedTokens,
    "identity" | "accessExpiresAt" | "idExpiresAt"
  >,
  refreshExpiresAt: number,
  key: Buffer,
  previousRefreshToken?: string,
) {
  const now = epochSeconds();
  const shortLimit = Math.min(now + MAX_SHORT_TOKEN_AGE, refreshExpiresAt);
  const accessExpiresAt = Math.min(shortLimit, verified.accessExpiresAt);
  const idExpiresAt = Math.min(shortLimit, verified.idExpiresAt);
  if (
    accessExpiresAt <= now ||
    idExpiresAt <= now ||
    refreshExpiresAt > now + REFRESH_LIFETIME
  )
    return false;

  const payload = Buffer.from(
    JSON.stringify({
      sub: verified.identity.sub,
      refreshExpiresAt,
      access: digest(tokens.accessToken),
      id: digest(tokens.idToken),
      refresh: digest(tokens.refreshToken),
    }),
  ).toString("base64url");
  const session = `${payload}.${sign(payload, key)}`;
  const entries = [
    {
      name: cookieName("access"),
      value: tokens.accessToken,
      expiresAt: accessExpiresAt,
    },
    { name: cookieName("id"), value: tokens.idToken, expiresAt: idExpiresAt },
    {
      name: cookieName("refresh"),
      value: tokens.refreshToken,
      expiresAt: refreshExpiresAt,
    },
    {
      name: cookieName("session"),
      value: session,
      expiresAt: refreshExpiresAt,
    },
  ];
  let totalBytes = 0;
  for (const { name, value } of entries) {
    const bytes = Buffer.byteLength(encodeURIComponent(value));
    if (bytes > MAX_COOKIE_VALUE_BYTES) return false;
    totalBytes += name.length + 3 + bytes;
  }
  if (totalBytes > MAX_AUTH_HEADER_BYTES) return false;

  for (const { name, value, expiresAt } of entries) {
    // An in-flight renewal must not reissue an unchanged cookie cleared by logout.
    if (name === cookieName("refresh") && value === previousRefreshToken)
      continue;
    store.set(name, value, cookieOptions(expiresAt));
  }
  return true;
}

export function clearSessionCookies(store: Pick<CookieStore, "set">) {
  for (const name of COOKIE_NAMES)
    store.set(cookieName(name), "", cookieOptions(0));
}
