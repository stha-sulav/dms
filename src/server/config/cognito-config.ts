import "server-only";

import { z } from "zod";

const cognitoConfigSchema = z
  .object({
    AWS_REGION: z.string().regex(/^[a-z]+(?:-[a-z0-9]+)+-\d+$/),
    COGNITO_USER_POOL_ID: z.string().regex(/^[a-z0-9-]+_[a-zA-Z0-9]+$/),
    COGNITO_CLIENT_ID: z.string().regex(/^[\w+]+$/),
    COGNITO_CLIENT_SECRET: z
      .string()
      .refine((value) => value.trim().length > 0),
  })
  .refine(({ AWS_REGION, COGNITO_USER_POOL_ID }) =>
    COGNITO_USER_POOL_ID.startsWith(`${AWS_REGION}_`),
  );

export function parseCognitoConfig(input: unknown) {
  const parsed = cognitoConfigSchema.safeParse(input);
  if (!parsed.success) return null;

  return {
    region: parsed.data.AWS_REGION,
    userPoolId: parsed.data.COGNITO_USER_POOL_ID,
    clientId: parsed.data.COGNITO_CLIENT_ID,
    clientSecret: parsed.data.COGNITO_CLIENT_SECRET,
  };
}

export function readCognitoConfig() {
  return parseCognitoConfig({
    AWS_REGION: process.env.AWS_REGION,
    COGNITO_USER_POOL_ID: process.env.COGNITO_USER_POOL_ID,
    COGNITO_CLIENT_ID: process.env.COGNITO_CLIENT_ID,
    COGNITO_CLIENT_SECRET: process.env.COGNITO_CLIENT_SECRET,
  });
}
