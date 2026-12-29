import "server-only";

import { getAcceptedCognitoUser } from "@/features/auth/server/cognito-access";
import { projectCognitoName } from "@/features/users/server/user-repository";
import type { VerifiedTokens } from "@/server/auth/cognito-tokens";
import { reportServerError } from "@/server/report-server-error";
import { readCognitoProfile } from "./cognito-profile";

export async function synchronizeCognitoName(
  userId: string,
  verified: VerifiedTokens,
  token: string,
  source: { kind: "account-save"; expectedName: string } | { kind: "session" },
) {
  const event = `Cognito name projection (${source.kind})`;
  try {
    const result = await projectCognitoName(
      { id: userId, sub: verified.identity.sub },
      async () => {
        const account = await getAcceptedCognitoUser(verified, token);
        if (account.status !== "accepted") {
          console.warn(event, {
            stage: "cognito-read",
            status: account.status,
          });
          return undefined;
        }
        const { name } = readCognitoProfile(account.attributes);
        if (
          name === undefined ||
          (source.kind === "account-save" && name !== source.expectedName)
        ) {
          console.warn(event, {
            stage: "cognito-read",
            status: "name-unconfirmed",
          });
          return undefined;
        }
        return name;
      },
    );
    if (result === "row-missing" || result === "row-not-updated")
      console.warn(event, { stage: "postgresql", status: result });
  } catch (error) {
    reportServerError(`${event} PostgreSQL operation failed`, error);
  }
}
