import "server-only";

import {
  type AttributeType,
  GetUserAttributeVerificationCodeCommand,
  UpdateUserAttributesCommand,
  VerifyUserAttributeCommand,
} from "@aws-sdk/client-cognito-identity-provider";
import { z } from "zod";
import { getCognitoConnection } from "@/server/aws/cognito-client";
import { validNamedTimezone } from "@/shared/lib/patient-date-time";
import { profileSchema } from "../schemas/profile-schema";

export const phonePattern = /^\+[1-9]\d{6,14}$/;

export function readCognitoProfile(attributes: AttributeType[]) {
  function value(name: string) {
    const matches = attributes.filter((attribute) => attribute.Name === name);
    return matches.length === 1 ? matches[0].Value : undefined;
  }
  const name = profileSchema.shape.fullName.safeParse(value("name"));
  const birthdate = z.iso
    .date()
    .refine((date) => !date.startsWith("0000"))
    .safeParse(value("birthdate"));
  const phone = value("phone_number");
  return {
    name: name.success ? name.data : undefined,
    birthdate: birthdate.success ? birthdate.data : undefined,
    zoneinfo: validNamedTimezone(value("zoneinfo")),
    picture: value("picture"),
    phone: phone && phonePattern.test(phone) ? phone : undefined,
    phoneVerified: value("phone_number_verified") === "true",
  };
}

function selfServiceClient() {
  const connection = getCognitoConnection();
  if (!connection) throw new Error("Cognito unavailable.");
  return connection.singleAttemptClient;
}

type EditableAttribute =
  | "name"
  | "birthdate"
  | "zoneinfo"
  | "picture"
  | "phone_number";

export function updateCognitoProfile(
  token: string,
  changes: Partial<Record<EditableAttribute, string>>,
) {
  return selfServiceClient().send(
    new UpdateUserAttributesCommand({
      AccessToken: token,
      UserAttributes: Object.entries(changes).map(([Name, Value]) => ({
        Name,
        Value,
      })),
    }),
    { abortSignal: AbortSignal.timeout(8_000) },
  );
}

export function sendCognitoPhoneCode(token: string) {
  return selfServiceClient().send(
    new GetUserAttributeVerificationCodeCommand({
      AccessToken: token,
      AttributeName: "phone_number",
    }),
    { abortSignal: AbortSignal.timeout(8_000) },
  );
}

export function verifyCognitoPhone(token: string, code: string) {
  return selfServiceClient().send(
    new VerifyUserAttributeCommand({
      AccessToken: token,
      AttributeName: "phone_number",
      Code: code,
    }),
    { abortSignal: AbortSignal.timeout(8_000) },
  );
}
