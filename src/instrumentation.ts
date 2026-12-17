import type { Instrumentation } from "next";
import { reportServerError } from "@/server/report-server-error";

export const onRequestError: Instrumentation.onRequestError = (
  error,
  _request,
  context,
) => {
  reportServerError(`Unhandled ${context.routeType} error`, error);
};
