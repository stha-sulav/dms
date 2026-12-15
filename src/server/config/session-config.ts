import "server-only";

export function readSessionKey() {
  const secret = process.env.AUTH_SESSION_SECRET;
  return secret && /^[a-f0-9]{64}$/i.test(secret)
    ? Buffer.from(secret, "hex")
    : null;
}
