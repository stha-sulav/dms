import "server-only";

import { z } from "zod";

export const reportGatewayOrigin =
  "https://68tp2c1el7.execute-api.us-east-1.amazonaws.com";
const reportConfigSchema = z.object({
  AWS_REGION: z.literal("us-east-1"),
  REPORT_API_URL: z.literal(`${reportGatewayOrigin}/reports`),
});

export function parseReportConfig(input: unknown) {
  // Match the original URL so normalized ports, paths and delimiters also fail.
  const parsed = reportConfigSchema.safeParse(input);
  if (!parsed.success) return null;

  return {
    region: parsed.data.AWS_REGION,
    url: new URL(parsed.data.REPORT_API_URL),
  };
}

export function readReportConfig() {
  return parseReportConfig({
    AWS_REGION: process.env.AWS_REGION,
    REPORT_API_URL: process.env.REPORT_API_URL,
  });
}
