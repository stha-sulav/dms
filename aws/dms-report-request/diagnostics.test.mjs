import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import { CognitoJwtVerifier } from "aws-jwt-verify";
import { JwtInvalidSignatureError } from "aws-jwt-verify/error";
import { services } from "../fixtures/report-lambda-mocks.mjs";

const { handler } = await import("./index.mjs");
const account = "000000000000";
const caller = `arn:aws:sts::${account}:assumed-role/TestWeb/i-00000000000000000`;
const requestId = "10000000-0000-4000-8000-000000000001";
const patientId = "10000000-0000-4000-8000-000000000002";
const reportId = "10000000-0000-4000-8000-000000000003";
const subject = "10000000-0000-4000-8000-000000000004";
const gatewayRequestId = "Synthetic_A1b2=";
const token = "synthetic.access.token";
const forbidden = '{"error":"Forbidden"}';
let log;

function submit({
  userArn = caller,
  jwt = token,
  gatewayId = gatewayRequestId,
} = {}) {
  return handler(
    {
      routeKey: "POST /reports",
      requestContext: {
        requestId: gatewayId,
        authorizer: { iam: { userArn } },
      },
      headers: jwt === null ? {} : { "x-dms-cognito-access-token": jwt },
      body: JSON.stringify({ patientId, reportId }),
    },
    { awsRequestId: requestId },
  );
}

function assertDiagnostic(code, status, extra = { gatewayRequestId }) {
  assert.deepEqual(
    log.mock.calls.map(({ arguments: args }) => args),
    [[JSON.stringify({ code, status, requestId, ...extra })]],
  );
  log.mock.resetCalls();
}

beforeEach((t) => {
  const settings = {
    LIVE: "true",
    REPORT_PATIENT_SCOPE: "dynamic",
    APP_ROLE_ARN: `arn:aws:iam::${account}:role/TestWeb`,
    REPORT_OWNERSHIP_FUNCTION_ARN: `arn:aws:lambda:us-east-1:${account}:function:dms-report-export`,
    COGNITO_USER_POOL_ID: "us-east-1_Diagnostics",
    COGNITO_CLIENT_ID: "syntheticclient",
    TABLE_NAME: "synthetic-table",
    QUEUE_URL: "https://sqs.us-east-1.example.test/synthetic",
  };
  for (const [key, value] of Object.entries(settings)) {
    const previous = process.env[key];
    process.env[key] = value;
    t.after(() => {
      if (previous === undefined) delete process.env[key];
      else process.env[key] = previous;
    });
  }
  log = t.mock.method(console, "error", () => {});
  services.lambda = () => assert.fail("Unexpected ownership invocation");
  services.sqs = () => assert.fail("Unexpected queue write");
  services.dynamo = () => assert.fail("Unexpected database write");
});

test("distinguishes missing caller context from a different role", async () => {
  for (const [userArn, code] of [
    [null, "caller_context_missing"],
    [caller.replace("TestWeb", "OtherRole"), "caller_mismatch"],
  ]) {
    const response = await submit({ userArn });
    assert.equal(response.statusCode, 403);
    assert.equal(response.body, forbidden);
    assertDiagnostic(code, 403);
  }
});

test("distinguishes absent, malformed, unverified and rejected token claims", async (t) => {
  const verify = t.mock.fn(() => {
    throw new JwtInvalidSignatureError(`Synthetic invalid signature ${token}`);
  });
  t.mock.method(CognitoJwtVerifier, "create", () => ({ verify }));
  for (const [jwt, code] of [
    [null, "token_missing"],
    ["", "token_missing"],
    ["synthetic.access.token,another.access.token", "token_shape_invalid"],
    [token, "token_verification_failed"],
  ]) {
    const response = await submit({ jwt });
    assert.equal(response.statusCode, 403);
    assert.equal(response.body, forbidden);
    assertDiagnostic(code, 403);
  }
  assert.equal(verify.mock.callCount(), 1);
  verify.mock.mockImplementation(() => ({
    sub: subject,
    exp: 1,
    "cognito:groups": ["PATIENT", "ADMIN"],
  }));
  assert.equal((await submit()).statusCode, 403);
  assertDiagnostic("claims_rejected", 403);
});

test("logs only allowlisted Invoke metadata and drops invalid Gateway IDs", async (t) => {
  process.env.COGNITO_USER_POOL_ID = "us-east-1_InvokeDiagnostics";
  t.mock.method(CognitoJwtVerifier, "create", () => ({
    verify: async () => ({
      sub: subject,
      exp: 1,
      "cognito:groups": ["PATIENT"],
    }),
  }));
  const sensitive = `SYNTHETIC_CREDENTIAL ${token} ${caller} ${patientId} ${subject} https://example.test/?X-Amz-Signature=synthetic`;
  for (const [name, sdkStatus, extra] of [
    [
      "AccessDeniedException",
      403,
      { sdkErrorName: "AccessDeniedException", sdkStatus: 403 },
    ],
    [sensitive, 123456, {}],
  ]) {
    services.lambda = () => {
      throw Object.assign(Error(sensitive), {
        name,
        $metadata: { httpStatusCode: sdkStatus, requestId: sensitive },
      });
    };
    const response = await submit({ gatewayId: sensitive });
    assert.equal(response.statusCode, 503);
    assert.equal(response.body, '{"error":"Report authorization unavailable"}');
    assertDiagnostic("invoke_rejected", 503, extra);
  }
  services.lambda = () => ({
    StatusCode: 200,
    Payload: Buffer.from(sensitive),
  });
  assert.equal((await submit()).statusCode, 503);
  assertDiagnostic("invoke_response_invalid", 503);
});
