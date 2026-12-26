import {
  DynamoDBClient,
  GetItemCommand,
  PutItemCommand,
  UpdateItemCommand,
} from "@aws-sdk/client-dynamodb";
import { InvokeCommand, LambdaClient } from "@aws-sdk/client-lambda";
import { SendMessageCommand, SQSClient } from "@aws-sdk/client-sqs";
import {
  authorizationDigest,
  isUuid,
  newJobAuthorization,
  str,
} from "../report-job.mjs";
import { VERIFY_REPORT_OWNERSHIP } from "../report-ownership.mjs";
import { verifyPatientSubject } from "./patient-authorization.mjs";

const db = new DynamoDBClient({ maxAttempts: 2 });
const queue = new SQSClient({ maxAttempts: 1 });
const lambda = new LambdaClient({ maxAttempts: 1 });
const ownershipTimeoutMs = 12_000;
const dispatchLeaseMs = 30_000;
const weekMs = 7 * 86_400_000;
const reply = (statusCode, data) => ({
  statusCode,
  headers: { "content-type": "application/json", "cache-control": "no-store" },
  body: JSON.stringify(data),
});
const isConditionalFailure = (error) =>
  error.name === "ConditionalCheckFailedException";

const invokeErrorNames = new Set([
  "AccessDeniedException",
  "CredentialsProviderError",
  "EC2AccessDeniedException",
  "EC2ThrottledException",
  "EC2UnexpectedException",
  "ENILimitReachedException",
  "InvalidSecurityGroupIDException",
  "InvalidSubnetIDException",
  "KMSAccessDeniedException",
  "KMSDisabledException",
  "KMSInvalidStateException",
  "KMSNotFoundException",
  "ResourceConflictException",
  "ResourceNotFoundException",
  "ResourceNotReadyException",
  "ServiceException",
  "SubnetIPAddressLimitReachedException",
  "TimeoutError",
  "TooManyRequestsException",
]);

function invokeErrorDetails(error) {
  const name = error?.name;
  const status = error?.$metadata?.httpStatusCode;
  return {
    ...(invokeErrorNames.has(name) && { sdkErrorName: name }),
    ...(Number.isInteger(status) &&
      status >= 400 &&
      status <= 599 && { sdkStatus: status }),
  };
}

function failedReply(event, context, code, response, details) {
  const requestId = context?.awsRequestId;
  const gatewayRequestId = event.requestContext?.requestId;
  console.error(
    JSON.stringify({
      code,
      status: response.statusCode,
      ...(isUuid(requestId) && { requestId }),
      ...(typeof gatewayRequestId === "string" &&
        /^[A-Za-z0-9_-]{8,32}={0,2}$/.test(gatewayRequestId) && {
          gatewayRequestId,
        }),
      ...details,
    }),
  );
  return response;
}

function isApprovedCaller(caller, roleArn) {
  const role = roleArn?.match(
    /^arn:(aws):iam::([0-9]{12}):role\/(?:[^/]+\/)*([^/]+)$/,
  );
  return (
    role &&
    typeof caller === "string" &&
    caller.startsWith(`arn:${role[1]}:sts::${role[2]}:assumed-role/${role[3]}/`)
  );
}

async function verifyOwnership(functionArn, subject, patientId) {
  const controller = new AbortController();
  const invocation = new InvokeCommand({
    FunctionName: functionArn,
    InvocationType: "RequestResponse",
    Payload: Buffer.from(
      JSON.stringify({
        operation: VERIFY_REPORT_OWNERSHIP,
        subject,
        patientId,
      }),
    ),
  });
  let timer;
  const deadline = new Promise((_, reject) => {
    timer = setTimeout(() => {
      controller.abort();
      reject(Error("Report ownership invocation timed out"));
    }, ownershipTimeoutMs);
  });
  try {
    const { StatusCode, FunctionError, Payload } = await Promise.race([
      lambda.send(invocation, { abortSignal: controller.signal }),
      deadline,
    ]);
    if (
      StatusCode !== 200 ||
      FunctionError !== undefined ||
      !(Payload instanceof Uint8Array)
    )
      return { code: "invoke_response_invalid" };

    const result = Buffer.from(Payload).toString("utf8");
    if (result === "true") return { owned: true };
    if (result === "false") return { owned: false };
    return { code: "invoke_response_invalid" };
  } catch (error) {
    return { code: "invoke_rejected", details: invokeErrorDetails(error) };
  } finally {
    clearTimeout(timer);
  }
}

async function acceptReport(TableName, QueueUrl, patientId, reportId, now) {
  const Key = { patientId: str(patientId), reportId: str(reportId) };
  const ref = { TableName, Key };
  const result = (status) =>
    reply(status === "Processing" ? 202 : 200, { reportId, status });
  const unconfirmed = () =>
    reply(503, { error: "Dispatch unconfirmed", reportId });

  const authorization = newJobAuthorization();
  const digest = str(authorizationDigest(authorization));
  const updatedAt = str(new Date(now).toISOString());
  const lease = { N: String(now + dispatchLeaseMs) };
  try {
    await db.send(
      new PutItemCommand({
        TableName,
        Item: {
          ...Key,
          status: str("Processing"),
          rangeStart: str(new Date(now - weekMs).toISOString()),
          rangeEnd: updatedAt,
          createdAt: updatedAt,
          updatedAt,
          authorizationDigest: digest,
          dispatch: str("Pending"),
          dispatchLeaseUntil: lease,
        },
        ConditionExpression: "attribute_not_exists(reportId)",
      }),
    );
  } catch (error) {
    if (!isConditionalFailure(error)) throw error;
    const { Item } = await db.send(
      new GetItemCommand({ ...ref, ConsistentRead: true }),
    );
    const status = Item?.status?.S;
    if (
      status === "Ready" ||
      status === "Failed" ||
      (status === "Processing" && Item.dispatch?.S === "Sent")
    )
      return result(status);
    if (
      status !== "Processing" ||
      !Item.authorizationDigest?.S ||
      !["Pending", "Unknown"].includes(Item.dispatch?.S) ||
      !(Number(Item.dispatchLeaseUntil?.N) <= now)
    )
      return unconfirmed();

    // Rotate the capability only while dispatch is unconfirmed. A worker's
    // confirmation and a retry's rotation compete on the same digest.
    try {
      await db.send(
        new UpdateItemCommand({
          ...ref,
          ConditionExpression:
            "#s=:processing AND authorizationDigest=:previous AND dispatch IN (:pending, :unknown) AND dispatchLeaseUntil<=:now",
          UpdateExpression:
            "SET authorizationDigest=:digest, dispatch=:pending, dispatchLeaseUntil=:lease, updatedAt=:time",
          ExpressionAttributeNames: { "#s": "status" },
          ExpressionAttributeValues: {
            ":processing": str("Processing"),
            ":previous": Item.authorizationDigest,
            ":pending": str("Pending"),
            ":unknown": str("Unknown"),
            ":digest": digest,
            ":now": { N: String(now) },
            ":lease": lease,
            ":time": updatedAt,
          },
        }),
      );
    } catch (error) {
      if (isConditionalFailure(error)) return unconfirmed();
      throw error;
    }
  }

  let dispatch = "Sent";
  try {
    await queue.send(
      new SendMessageCommand({
        QueueUrl,
        MessageBody: JSON.stringify({ patientId, reportId, authorization }),
      }),
      { abortSignal: AbortSignal.timeout(5_000) },
    );
  } catch {
    // A timeout can occur after SQS accepted the message. The worker can
    // still confirm it; a later authorized request can recover a lost send.
    dispatch = "Unknown";
  }
  try {
    await db.send(
      new UpdateItemCommand({
        ...ref,
        ConditionExpression:
          "#s=:processing AND dispatch=:pending AND authorizationDigest=:digest",
        UpdateExpression:
          "SET dispatch=:dispatch, dispatchLeaseUntil=:now, updatedAt=:time",
        ExpressionAttributeNames: { "#s": "status" },
        ExpressionAttributeValues: {
          ":processing": str("Processing"),
          ":pending": str("Pending"),
          ":digest": digest,
          ":dispatch": str(dispatch),
          ":now": { N: String(Date.now()) },
          ":time": str(new Date().toISOString()),
        },
      }),
    );
  } catch (error) {
    if (!isConditionalFailure(error)) throw error;
    const { Item } = await db.send(
      new GetItemCommand({ ...ref, ConsistentRead: true }),
    );
    if (["Ready", "Failed"].includes(Item?.status?.S))
      return result(Item.status.S);
    if (Item?.status?.S === "Processing" && Item.dispatch?.S === "Sent")
      return result("Processing");
    return unconfirmed();
  }
  return dispatch === "Sent" ? result("Processing") : unconfirmed();
}

export async function handler(event, context) {
  const fail = (code, status, body, details) =>
    failedReply(event, context, code, reply(status, body), details);
  const {
    TABLE_NAME: TableName,
    QUEUE_URL: QueueUrl,
    LIVE,
    APP_ROLE_ARN,
    REPORT_PATIENT_SCOPE,
    REPORT_OWNERSHIP_FUNCTION_ARN: ownershipArn,
  } = process.env;
  if (event.routeKey !== "POST /reports" || event.isBase64Encoded)
    return fail("invalid_request", 400, { error: "Invalid request" });
  if (LIVE === "true") {
    const caller = event.requestContext?.authorizer?.iam?.userArn;
    if (!isApprovedCaller(caller, APP_ROLE_ARN))
      return fail(
        typeof caller === "string" && caller.length
          ? "caller_mismatch"
          : "caller_context_missing",
        403,
        { error: "Forbidden" },
      );
    if (
      !TableName ||
      !QueueUrl ||
      REPORT_PATIENT_SCOPE !== "dynamic" ||
      !/^arn:aws:lambda:us-east-1:[0-9]{12}:function:dms-report-export$/.test(
        ownershipArn ?? "",
      )
    )
      return fail("configuration_invalid", 503, {
        error: "Missing or invalid configuration",
      });
  }

  let body;
  try {
    body = typeof event.body === "string" ? JSON.parse(event.body) : null;
  } catch {
    return fail("invalid_body", 400, { error: "Invalid JSON" });
  }
  const { patientId, reportId } = body ?? {};
  if (!isUuid(patientId) || !isUuid(reportId) || Object.keys(body).length !== 2)
    return fail("invalid_body", 400, { error: "Expected two lowercase UUIDs" });
  const now = Date.now();
  if (LIVE !== "true")
    return reply(200, {
      mode: "DRY_RUN",
      rangeStart: new Date(now - weekMs).toISOString(),
      rangeEnd: new Date(now).toISOString(),
      writes: 0,
      messages: 0,
    });

  const authorizationUnavailable = {
    error: "Report authorization unavailable",
  };
  let verification;
  try {
    verification = await verifyPatientSubject(
      event.headers?.["x-dms-cognito-access-token"],
      process.env,
    );
  } catch {
    return fail(
      "token_verification_unavailable",
      503,
      authorizationUnavailable,
    );
  }
  if (verification.code)
    return verification.unavailable
      ? fail(verification.code, 503, authorizationUnavailable)
      : fail(verification.code, 403, { error: "Forbidden" });

  let ownership;
  try {
    ownership = await verifyOwnership(
      ownershipArn,
      verification.subject,
      patientId,
    );
  } catch {
    return fail("invoke_rejected", 503, authorizationUnavailable);
  }
  if (ownership.code)
    return fail(
      ownership.code,
      503,
      authorizationUnavailable,
      ownership.details,
    );
  if (!ownership.owned)
    return fail("ownership_denied", 403, { error: "Forbidden" });

  try {
    const response = await acceptReport(
      TableName,
      QueueUrl,
      patientId,
      reportId,
      Date.now(),
    );
    return response.statusCode === 503
      ? failedReply(event, context, "dispatch_unavailable", response)
      : response;
  } catch {
    return fail("dispatch_unavailable", 503, {
      reportId,
      error: "Retry to check the same report",
    });
  }
}
