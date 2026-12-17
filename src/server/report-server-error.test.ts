import assert from "node:assert/strict";
import { test } from "node:test";
import { NotAuthorizedException } from "@aws-sdk/client-cognito-identity-provider";
import { reportServerError } from "./report-server-error";

test("server errors log the known provider or database code without logging sensitive error data", (t) => {
  const warning = t.mock.method(console, "warn", () => {});
  const privateDetails = "synthetic-private-details";
  const databaseFailure = Object.assign(new Error(privateDetails), {
    code: "42501",
    detail: privateDetails,
  });
  reportServerError(
    "Save profile failed",
    new Error(privateDetails, { cause: databaseFailure }),
  );
  reportServerError(
    "Save account failed",
    new NotAuthorizedException({ $metadata: {}, message: privateDetails }),
  );
  reportServerError(
    "Read profile failed",
    Object.assign(new Error(privateDetails), { code: privateDetails }),
  );
  assert.deepEqual(
    warning.mock.calls.map(({ arguments: args }) => args),
    [
      ["Save profile failed", { code: "42501" }],
      ["Save account failed", { code: "NotAuthorizedException" }],
      ["Read profile failed", { code: "UNKNOWN_ERROR" }],
    ],
  );
});
