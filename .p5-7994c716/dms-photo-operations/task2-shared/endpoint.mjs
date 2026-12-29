import { maxAssertionBodyBytes, verifyAssertion } from "./assertions.mjs";

export const reply = (statusCode, body) => ({
  statusCode,
  headers: {
    "content-type": "application/json",
    "cache-control": "private, no-store",
  },
  body: JSON.stringify(body),
});

export function createEndpoint(audience, handlers, settings = process.env) {
  return async (event) => {
    const operation = event?.routeKey;
    if (
      !Object.hasOwn(handlers, operation) ||
      event.requestContext?.http?.method !== "POST" ||
      event.rawPath !== operation.slice(5) ||
      event.rawQueryString ||
      event.isBase64Encoded
    )
      return reply(404, { error: "Unknown operation" });
    if (settings.TASK2_API_ENABLED !== "true")
      return reply(503, { error: "Operation unavailable" });
    const role = settings.APP_ROLE_ARN?.match(
      /^arn:(aws):iam::([0-9]{12}):role\/(?:[^/]+\/)*([^/]+)$/,
    );
    const caller = event.requestContext?.authorizer?.iam?.userArn;
    if (
      !role ||
      typeof caller !== "string" ||
      !caller.startsWith(
        `arn:${role[1]}:sts::${role[2]}:assumed-role/${role[3]}/`,
      )
    )
      return reply(403, { error: "Access denied" });
    const { body } = event;
    if (typeof body !== "string") return reply(400, { error: "Invalid body" });
    if (Buffer.byteLength(body) > maxAssertionBodyBytes)
      return reply(413, { error: "Body too large" });
    try {
      const owner = verifyAssertion({
        token: event.headers?.["x-dms-assertion"],
        publicKeys: JSON.parse(settings.TASK2_ASSERTION_PUBLIC_KEYS || "{}"),
        audience,
        operation,
        body,
      });
      if (!owner) return reply(403, { error: "Access denied" });
      let input;
      try {
        input = JSON.parse(body);
      } catch {
        return reply(400, { error: "Invalid body" });
      }
      if (!input || typeof input !== "object" || Array.isArray(input))
        return reply(400, { error: "Invalid body" });
      return await handlers[operation](owner, input);
    } catch {
      return reply(503, { error: "Operation unavailable" });
    }
  };
}

export function onlyFields(input, fields) {
  return Object.keys(input).every((key) => fields.includes(key));
}
