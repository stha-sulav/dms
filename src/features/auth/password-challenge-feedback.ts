export const passwordChallengeMessages = {
  expired:
    "This password setup attempt is no longer available. Sign in again to continue.",
  rejected:
    "Cognito could not complete password setup. Sign in again or contact your account administrator for help.",
  policy:
    "Your new password did not meet the account password policy. Sign in with your temporary password and choose a different password.",
  throttled: "Too many attempts. Wait a few minutes, then sign in again.",
  additional:
    "Your account requires another sign-in step. Contact your account administrator for help.",
  denied:
    "We could not grant application access. Sign in with your new password or contact your account administrator for help.",
  "email-unverified":
    "Your password was changed. Ask your account administrator to confirm your email is verified, then sign in with your new password.",
  disabled:
    "Your password was changed. Application access is disabled for this account. Contact your account administrator.",
  "role-missing":
    "Your password was changed. Ask your account administrator to assign your application role, then sign in with your new password.",
  "role-conflict":
    "Your password was changed. Your account has multiple application roles. Ask your account administrator to keep the correct role, then sign in again.",
  "role-changed":
    "Your password was changed. Your application role changed during sign-in. Sign in with your new password to pick up the current role.",
  unavailable:
    "We could not finish signing you in. Try your new password first. If it was not accepted, restart setup with your temporary password.",
} as const;

export type PasswordChallengeMessage = keyof typeof passwordChallengeMessages;
export const missingPasswordSetupProfile =
  "Your account is missing required profile information. Contact your account administrator to complete setup, then sign in again.";
