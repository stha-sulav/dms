import "server-only";

import { createHmac, timingSafeEqual } from "node:crypto";
import { cookies } from "next/headers";
import { readSessionKey } from "@/server/config/session-config";

const maxAge = 60 * 60;
const secure = process.env.NODE_ENV === "production";
const name = secure ? "__Host-dms-phone-change" : "dms-phone-change";

function digest(key: Buffer, value: string) {
  return createHmac("sha256", key).update(value).digest("hex");
}

export async function hasPendingPhoneChange(
  sub: string,
  verifiedPhone?: string,
) {
  const key = readSessionKey();
  const raw = (await cookies()).get(name)?.value;
  if (!key || !raw) return false;
  const [until, target, signature, extra] = raw.split(".");
  if (
    extra !== undefined ||
    !/^\d{10}$/.test(until) ||
    Number(until) <= Math.floor(Date.now() / 1000) ||
    !/^[a-f0-9]{64}$/.test(target ?? "") ||
    !/^[a-f0-9]{64}$/.test(signature ?? "")
  )
    return false;
  const valid = timingSafeEqual(
    Buffer.from(signature),
    Buffer.from(digest(key, `phone-change:${sub}:${until}:${target}`)),
  );
  return (
    valid &&
    (!verifiedPhone ||
      digest(key, `phone-target:${sub}:${verifiedPhone}`) !== target)
  );
}

export async function setPendingPhoneChange(sub: string, phone?: string) {
  const key = readSessionKey();
  const store = await cookies();
  const options = {
    httpOnly: true,
    sameSite: "lax" as const,
    path: "/",
    secure,
  };
  if (!phone || !key) {
    store.set(name, "", { ...options, expires: new Date(0) });
    return;
  }
  const until = String(Math.floor(Date.now() / 1000) + maxAge);
  const target = digest(key, `phone-target:${sub}:${phone}`);
  const signed = digest(key, `phone-change:${sub}:${until}:${target}`);
  store.set(name, `${until}.${target}.${signed}`, {
    ...options,
    expires: new Date(Number(until) * 1000),
  });
}
