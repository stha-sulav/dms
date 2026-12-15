import "server-only";

import { headers } from "next/headers";

export async function hasActionOrigin() {
  // Next checks Origin against the request host. Reject missing or opaque origins.
  const origin = (await headers()).get("origin");
  if (!origin) return false;
  try {
    const { protocol } = new URL(origin);
    return (
      protocol === "https:" ||
      (protocol === "http:" && process.env.NODE_ENV !== "production")
    );
  } catch {
    return false;
  }
}
