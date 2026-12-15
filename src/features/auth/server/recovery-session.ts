import "server-only";

import { GetUserCommand } from "@aws-sdk/client-cognito-identity-provider";
import { cookies } from "next/headers";
import { getCognitoConnection } from "@/server/aws/cognito-client";
import { readSessionKey } from "@/server/config/session-config";
import { emailSchema } from "../schemas/email-schema";
import {
  clearSessionCookies,
  readSessionCookies,
  readSessionMetadata,
} from "./session-cookies";

export async function findRecoverySessionCleanup(email: string) {
  const store = await cookies();
  const session = readSessionCookies(store);
  if (!session.access) return;

  const key = readSessionKey();
  const metadata = key && readSessionMetadata(session, key);
  if (!metadata) return;

  try {
    const connection = getCognitoConnection();
    if (!connection) return;
    // Resolve the current email before resetting, while the access token can still be used.
    const { UserAttributes } = await connection.client.send(
      new GetUserCommand({ AccessToken: session.access }),
    );
    const attributes = new Map(
      UserAttributes?.map(({ Name, Value }) => [Name, Value]),
    );
    const currentEmail = emailSchema.safeParse(attributes.get("email"));
    if (
      attributes.get("sub") === metadata.sub &&
      attributes.get("email_verified") === "true" &&
      currentEmail.success &&
      currentEmail.data === email
    ) {
      return () => clearSessionCookies(store);
    }
  } catch {
    // Recovery can still proceed if Cognito cannot establish current ownership.
  }
}
