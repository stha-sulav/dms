import "server-only";

export function cognitoProfileEnabled() {
  return process.env.COGNITO_PROFILE_ENABLED === "true";
}

export function cognitoPhoneEnabled() {
  return (
    cognitoProfileEnabled() &&
    process.env.COGNITO_PROFILE_PHONE_ENABLED === "true"
  );
}
