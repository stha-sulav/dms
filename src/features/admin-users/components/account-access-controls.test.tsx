import assert from "node:assert/strict";
import { mock, test } from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import type { AccountAccessResult } from "../admin-user-types";
import {
  AccountAccessFeedback,
  submitConfirmedAccountAccess,
} from "./account-access-controls";

const confirmation = {
  status: "eligible",
  enabled: "enabled",
  expectedState: "fixture-snapshot",
} as const;

test("a cancelled confirmation is inert and an in-flight confirmation can submit only once", async () => {
  const inFlight = { current: false };
  const pending = Promise.withResolvers<AccountAccessResult>();
  const submit = mock.fn(() => pending.promise);
  assert.equal(
    await submitConfirmedAccountAccess(null, inFlight, submit),
    undefined,
  );
  assert.equal(submit.mock.callCount(), 0);

  const first = submitConfirmedAccountAccess(confirmation, inFlight, submit);
  assert.equal(inFlight.current, true);
  assert.equal(
    await submitConfirmedAccountAccess(confirmation, inFlight, submit),
    undefined,
  );
  assert.equal(submit.mock.callCount(), 1);
  pending.resolve({
    status: "success",
    enabled: "suspended",
    operationId: "fixture-operation",
  });
  assert.equal((await first)?.status, "success");
  assert.equal(inFlight.current, false);
});

test("pending and unconfirmed feedback never claim success", async () => {
  const inFlight = { current: false };
  const pending = renderToStaticMarkup(<AccountAccessFeedback pending />);
  assert.match(pending, /<output[^>]*>Checking account access/);
  assert.doesNotMatch(pending, /Account suspended|Account restored/);

  const uncertain = renderToStaticMarkup(
    <AccountAccessFeedback
      feedback={{ status: "unconfirmed", operationId: "fixture-operation" }}
    />,
  );
  assert.match(
    uncertain,
    /role="alert".*could not be confirmed.*fixture-operation/,
  );
  assert.doesNotMatch(uncertain, /Account suspended|Account restored/);
  const result = await submitConfirmedAccountAccess(
    confirmation,
    inFlight,
    async () => {
      throw new Error("fixture network");
    },
  );
  assert.deepEqual(result, { status: "connection-lost" });
  assert.equal(inFlight.current, false);
  const confirmed = renderToStaticMarkup(
    <AccountAccessFeedback
      feedback={{
        status: "success",
        enabled: "suspended",
        operationId: "fixture-operation",
      }}
    />,
  );
  assert.match(confirmed, /<output[^>]*>Account suspended/);
});
