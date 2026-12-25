import {
  createHash,
  createPrivateKey,
  createPublicKey,
  sign,
  verify,
} from "node:crypto";

export const routes = {
  reportList: "/report-reads/list",
  reportDownload: "/report-reads/download",
  photoStage: "/photo-uploads/stage",
  photoCheck: "/photo-uploads/check",
  photoRead: "/profile-photos/read",
};
export const maxPhotoBytes = 768 * 1024;
export const maxAssertionBodyBytes = 1024 * 1024 + 4096;
export const isUuid = (value) =>
  typeof value === "string" &&
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(
    value,
  );
export const sha256 = (body) => createHash("sha256").update(body).digest("hex");
const issuer = "dms-web";
const lifetime = 45;
const keyId = /^[A-Za-z0-9_-]{1,64}$/;
const encode = (object) =>
  Buffer.from(JSON.stringify(object)).toString("base64url");

export function signAssertion({
  privateKey,
  kid,
  audience,
  path,
  owner,
  body,
  now = Math.floor(Date.now() / 1000),
}) {
  const key = Buffer.isBuffer(privateKey)
    ? createPrivateKey({ key: privateKey, format: "der", type: "pkcs8" })
    : createPrivateKey(privateKey);
  if (key.asymmetricKeyType !== "ed25519" || !keyId.test(kid) || !isUuid(owner))
    throw new Error("Invalid assertion signing configuration");
  const header = encode({ alg: "EdDSA", typ: "dms-assertion+jwt", kid });
  const claims = encode({
    iss: issuer,
    aud: audience,
    op: `POST ${path}`,
    sub: owner,
    digest: sha256(body),
    iat: now,
    exp: now + lifetime,
  });
  const message = `${header}.${claims}`;
  return `${message}.${sign(null, Buffer.from(message), key).toString("base64url")}`;
}

export function verifyAssertion({
  token,
  publicKeys,
  audience,
  operation,
  body,
  now = Math.floor(Date.now() / 1000),
}) {
  if (
    typeof token !== "string" ||
    token.length > 2048 ||
    Buffer.byteLength(body) > maxAssertionBodyBytes
  )
    return null;
  const parts = token.split(".");
  if (
    parts.length !== 3 ||
    !parts.every((part) => /^[A-Za-z0-9_-]+$/.test(part))
  )
    return null;
  try {
    const [header, payload, signature] = parts;
    const { alg, typ, kid } = JSON.parse(
      Buffer.from(header, "base64url").toString("utf8"),
    );
    if (
      alg !== "EdDSA" ||
      typ !== "dms-assertion+jwt" ||
      typeof kid !== "string" ||
      !keyId.test(kid) ||
      !publicKeys ||
      !Object.hasOwn(publicKeys, kid)
    )
      return null;
    const key = createPublicKey(publicKeys[kid]);
    const bytes = Buffer.from(signature, "base64url");
    if (
      key.asymmetricKeyType !== "ed25519" ||
      bytes.length !== 64 ||
      !verify(null, Buffer.from(`${header}.${payload}`), key, bytes)
    )
      return null;
    const { iss, aud, op, sub, digest, iat, exp } = JSON.parse(
      Buffer.from(payload, "base64url").toString("utf8"),
    );
    if (
      iss !== issuer ||
      aud !== audience ||
      op !== operation ||
      !isUuid(sub) ||
      digest !== sha256(body) ||
      !Number.isSafeInteger(iat) ||
      !Number.isSafeInteger(exp) ||
      iat > now + 5 ||
      exp <= now ||
      exp - iat !== lifetime
    )
      return null;
    return sub;
  } catch {
    return null;
  }
}
