import "server-only";

import {
  createCipheriv,
  createDecipheriv,
  createHash,
  createHmac,
  randomBytes,
} from "node:crypto";
import { and, eq, gt, isNull, lte, or, sql } from "drizzle-orm";
import type { cookies } from "next/headers";
import { z } from "zod";
import {
  professionalVerificationContexts as contexts,
  professionalProvisioningOperations as operations,
} from "@/db/schema/professional-provisioning";
import type { ProvisioningOperation } from "@/features/admin-users/server/professional-provisioning-repository";
import { readSessionKey } from "@/server/config/session-config";
import type { SessionTokens } from "./cognito-authentication";
import { cookieName, cookieOptions } from "./session-cookies";

type CookieStore = Awaited<ReturnType<typeof cookies>>;
const handlePattern = /^[a-zA-Z0-9_-]{43}$/;
const tokenSchema = z.strictObject({
  accessToken: z.string().min(1).max(16_384),
  idToken: z.string().min(1).max(16_384),
  refreshToken: z.string().min(1).max(16_384),
});
const lifetimeSeconds = 5 * 60;
const contextCookie = () => cookieName("professional-verification");

function encryptionKey(key: Buffer, handle: string) {
  return createHmac("sha256", key)
    .update(`dms-professional-verification-v1.${handle}`)
    .digest();
}

export function sealVerificationTokens(
  tokens: SessionTokens,
  key: Buffer,
  handle: string,
  operationId: string,
) {
  const nonce = randomBytes(12);
  const cipher = createCipheriv(
    "aes-256-gcm",
    encryptionKey(key, handle),
    nonce,
  );
  cipher.setAAD(Buffer.from(operationId));
  const ciphertext = Buffer.concat([
    cipher.update(JSON.stringify(tokenSchema.parse(tokens))),
    cipher.final(),
  ]);
  return Buffer.concat([nonce, cipher.getAuthTag(), ciphertext]).toString(
    "base64url",
  );
}

export function openVerificationTokens(
  sealed: string,
  key: Buffer,
  handle: string,
  operationId: string,
) {
  try {
    const data = Buffer.from(sealed, "base64url");
    const decipher = createDecipheriv(
      "aes-256-gcm",
      encryptionKey(key, handle),
      data.subarray(0, 12),
    );
    decipher.setAAD(Buffer.from(operationId));
    decipher.setAuthTag(data.subarray(12, 28));
    const plaintext = Buffer.concat([
      decipher.update(data.subarray(28)),
      decipher.final(),
    ]);
    return tokenSchema.safeParse(JSON.parse(plaintext.toString())).data;
  } catch {
    return undefined;
  }
}

function digest(handle: string) {
  return createHash("sha256").update(handle).digest("hex");
}

function readHandle(store: CookieStore) {
  const handle = store.get(contextCookie())?.value;
  return handle && handlePattern.test(handle) ? handle : undefined;
}

export async function startVerificationContext(
  store: CookieStore,
  operationId: string,
  tokens: SessionTokens,
  tokenExpiry: number,
) {
  const key = readSessionKey();
  if (!key) return false;
  const { db } = await import("@/db");
  const clock = Math.floor(Date.now() / 1000);
  const expires = Math.min(clock + lifetimeSeconds, tokenExpiry);
  if (expires <= clock) return false;
  const handle = randomBytes(32).toString("base64url");
  const state = {
    handleDigest: digest(handle),
    encryptedTokens: sealVerificationTokens(tokens, key, handle, operationId),
    expiresAt: new Date(expires * 1000),
  };
  await db
    .insert(contexts)
    .values({ id: operationId, ...state })
    .onConflictDoUpdate({ target: contexts.id, set: state });
  store.set(contextCookie(), handle, cookieOptions(expires));
  return true;
}

export function clearVerificationCookie(store: CookieStore) {
  if (store.get(contextCookie()))
    store.set(contextCookie(), "", cookieOptions(0));
}

export async function withVerificationContext<T>(
  store: CookieStore,
  action: "read" | "send" | "verify" | "cancel",
  run: (
    context: {
      operation: ProvisioningOperation;
      tokens: SessionTokens;
      expiresAt: Date;
      lastCodeAttemptAt: Date | null;
    },
    invalidate: () => Promise<void>,
  ) => Promise<T>,
) {
  const handle = readHandle(store);
  const key = readSessionKey();
  if (!handle || !key) return { status: "expired" } as const;
  const { db } = await import("@/db");
  const condition = and(
    eq(contexts.handleDigest, digest(handle)),
    action === "cancel"
      ? undefined
      : gt(contexts.expiresAt, sql`clock_timestamp()`),
  );
  if (action === "send" || action === "verify") {
    const field =
      action === "send" ? contexts.lastCodeAttemptAt : contexts.verifyAttempts;
    const cooldown =
      action === "send"
        ? sql`interval '60 seconds'`
        : sql`interval '5 seconds'`;
    const stamp = sql`clock_timestamp()`;
    const [attempt] = await db
      .update(contexts)
      .set(
        action === "send"
          ? { lastCodeAttemptAt: stamp }
          : { verifyAttempts: stamp },
      )
      .where(
        and(
          condition,
          or(isNull(field), lte(field, sql`clock_timestamp() - ${cooldown}`)),
        ),
      )
      .returning({ id: contexts.id });
    if (!attempt) {
      const [active] = await db
        .select({ id: contexts.id })
        .from(contexts)
        .where(condition);
      return { status: active ? "cooldown" : "expired" } as const;
    }
  }
  return db.transaction(async (tx) => {
    await tx.execute(sql`SET LOCAL statement_timeout = '5s'`);
    await tx.execute(
      sql`SET LOCAL idle_in_transaction_session_timeout = '30s'`,
    );
    // Lock this context while invoking Cognito so cancellation and replacement serialize.
    const [row] = await tx
      .select()
      .from(contexts)
      .where(condition)
      .for("update");
    if (!row?.encryptedTokens) return { status: "expired" } as const;
    const tokens = openVerificationTokens(
      row.encryptedTokens,
      key,
      handle,
      row.id,
    );
    const invalidate = async () => {
      await tx
        .update(contexts)
        .set({ encryptedTokens: null, handleDigest: null })
        .where(eq(contexts.id, row.id));
    };
    if (!tokens) {
      await invalidate();
      return { status: "expired" } as const;
    }
    const [operation] = await tx
      .select()
      .from(operations)
      .where(eq(operations.id, row.id));
    if (!operation) return { status: "expired" } as const;
    return run({ ...row, operation, tokens }, invalidate);
  });
}
