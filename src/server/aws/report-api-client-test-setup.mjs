import { registerHooks } from "node:module";
import { mock } from "node:test";

export const resolveCredentials = mock.fn(async () => ({
  accessKeyId: "SYNTHETIC_REPORT_KEY",
  secretAccessKey: "synthetic-report-signing-secret",
  sessionToken: "synthetic-report-session-token",
}));

export function defaultProvider() {
  return resolveCredentials;
}

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (
      specifier === "@aws-sdk/credential-provider-node" &&
      context.parentURL?.endsWith("/report-api-client.ts")
    )
      return { url: import.meta.url, shortCircuit: true };

    return nextResolve(
      specifier === "server-only"
        ? "next/dist/compiled/server-only/empty.js"
        : specifier,
      context,
    );
  },
});
