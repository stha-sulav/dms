import "server-only";

import { createHmac } from "node:crypto";

export function createCognitoSecretHash(
  username: string,
  clientId: string,
  clientSecret: string,
) {
  return createHmac("sha256", clientSecret)
    .update(username + clientId, "utf8")
    .digest("base64");
}
