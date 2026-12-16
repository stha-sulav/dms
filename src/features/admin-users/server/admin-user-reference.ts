import "server-only";

import {
  createCipheriv,
  createDecipheriv,
  createHash,
  createHmac,
  randomBytes,
} from "node:crypto";
import { z } from "zod";
import { directoryIdentity, providerToken } from "./cognito-admin";

const RECENT_TOKENS = 32;
const IV_BYTES = 12;
const TAG_BYTES = 16;
const MAX_REFERENCE_LENGTH = 32_000;

export const directoryCursor = z.strictObject({
  token: providerToken,
  recent: z.array(z.string().regex(/^[a-f0-9]{32}$/)).max(RECENT_TOKENS),
});

const envelope = z.strictObject({
  expiresAt: z.number().int(),
  data: z.unknown(),
});

const accessSnapshot = z.strictObject({
  enabled: z.enum(["enabled", "suspended"]),
  role: z.enum(["PATIENT", "DOCTOR", "NUTRITIONIST"]),
  updatedAt: z.iso.datetime().nullable(),
});

type ReferenceContext = {
  key: Buffer;
  actor: string;
  pool: string;
};

export function protectedDirectoryReferences(
  { key, actor, pool }: ReferenceContext,
  purpose:
    | "admin-user-directory"
    | "care-assignments"
    | "assigned-patients"
    | "patient-care-team",
) {
  const encryptionKey = createHmac("sha256", key)
    .update(`dms/${purpose}/references/v1`)
    .digest();

  function seal(data: unknown, binding: string, expiresIn: number) {
    const iv = randomBytes(IV_BYTES);
    const cipher = createCipheriv("aes-256-gcm", encryptionKey, iv);
    cipher.setAAD(Buffer.from(JSON.stringify([actor, pool, binding])));
    const ciphertext = Buffer.concat([
      cipher.update(
        JSON.stringify({ expiresAt: Date.now() + expiresIn, data }),
      ),
      cipher.final(),
    ]);
    return Buffer.concat([iv, cipher.getAuthTag(), ciphertext]).toString(
      "base64url",
    );
  }

  function open(reference: unknown, binding: string) {
    if (
      typeof reference !== "string" ||
      reference.length > MAX_REFERENCE_LENGTH ||
      !/^[A-Za-z0-9_-]+$/.test(reference)
    )
      return undefined;
    const bytes = Buffer.from(reference, "base64url");
    if (
      bytes.length <= IV_BYTES + TAG_BYTES ||
      bytes.toString("base64url") !== reference
    )
      return undefined;
    try {
      const decipher = createDecipheriv(
        "aes-256-gcm",
        encryptionKey,
        bytes.subarray(0, IV_BYTES),
      );
      decipher.setAAD(Buffer.from(JSON.stringify([actor, pool, binding])));
      decipher.setAuthTag(bytes.subarray(IV_BYTES, IV_BYTES + TAG_BYTES));
      const decoded = Buffer.concat([
        decipher.update(bytes.subarray(IV_BYTES + TAG_BYTES)),
        decipher.final(),
      ]);
      const result = envelope.safeParse(JSON.parse(decoded.toString("utf8")));
      if (result.success && result.data.expiresAt > Date.now())
        return result.data.data;
    } catch {
      return undefined;
    }
  }

  return { seal, open };
}

export function directoryReferences(context: ReferenceContext) {
  const { seal, open } = protectedDirectoryReferences(
    context,
    "admin-user-directory",
  );
  return {
    sealCursor: (cursor: z.output<typeof directoryCursor>, filters: string) =>
      seal(cursor, `list:${filters}`, 10 * 60_000),
    openCursor: (reference: unknown, filters: string) =>
      directoryCursor.safeParse(open(reference, `list:${filters}`)).data,
    sealAccount: (identity: z.output<typeof directoryIdentity>) =>
      seal(identity, "detail", 30 * 60_000),
    openAccount: (reference: unknown) =>
      directoryIdentity.safeParse(open(reference, "detail")).data,
    sealAccess: (
      snapshot: z.output<typeof accessSnapshot>,
      targetReference: string,
    ) => seal(snapshot, `access:${targetReference}`, 30 * 60_000),
    openAccess: (reference: unknown, targetReference: string) =>
      accessSnapshot.safeParse(open(reference, `access:${targetReference}`))
        .data,
  };
}

export function trackDirectoryToken(token: string, recent: readonly string[]) {
  const digest = createHash("sha256").update(token).digest("hex").slice(0, 32);
  if (recent.includes(digest)) return null;
  return [...recent.slice(1 - RECENT_TOKENS), digest];
}
