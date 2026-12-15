import { registerHooks } from "node:module";
import { mock } from "node:test";
import {
  ConfirmSignUpCommand,
  ResendConfirmationCodeCommand,
  SignUpCommand,
} from "@aws-sdk/client-cognito-identity-provider";

export const signup = mock.fn(async (_command) => ({ UserConfirmed: false }));
export const confirm = mock.fn(async (_command) => ({
  Session: "synthetic-private-session",
}));
export const resend = mock.fn(async (_command) => ({
  CodeDeliveryDetails: { Destination: "synthetic-private-destination" },
}));

export function getCognitoConnection() {
  return {
    client: {
      send(command) {
        if (command instanceof SignUpCommand) return signup(command);
        if (command instanceof ConfirmSignUpCommand) return confirm(command);
        if (command instanceof ResendConfirmationCodeCommand)
          return resend(command);
        throw new Error("Unexpected command in mocked Cognito client.");
      },
    },
    config: {
      clientId: "syntheticclientid",
      clientSecret: "synthetic-secret",
    },
  };
}

// Match Next.js's server-side handling of the marker when running tests in Node.
registerHooks({
  resolve(specifier, context, nextResolve) {
    // Route action tests through the real service without loading runtime settings.
    if (specifier === "@/server/aws/cognito-client") {
      return { url: import.meta.url, shortCircuit: true };
    }

    return nextResolve(
      specifier === "server-only"
        ? "next/dist/compiled/server-only/empty.js"
        : specifier,
      context,
    );
  },
});
