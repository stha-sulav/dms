if (process.env.DMS_SYNTHETIC_DEPLOYMENT !== "1") {
  throw new Error(
    "This Elastic Beanstalk bundle requires DMS_SYNTHETIC_DEPLOYMENT=1.",
  );
}

process.env.HOSTNAME = "127.0.0.1";
process.env.PORT ||= "5000";
if (
  !/^\d{1,5}$/.test(process.env.PORT) ||
  Number(process.env.PORT) < 1 ||
  Number(process.env.PORT) > 65535
) {
  throw new Error("Elastic Beanstalk PORT must be a valid TCP port.");
}
process.env.DMS_RDS_CA_FILE = "certificates/us-east-1-bundle.pem";

// Limit the normal SDK provider chain. This cannot block direct IMDS access.
process.env.AWS_EC2_METADATA_DISABLED = "true";
const emptyConfig = process.platform === "win32" ? "NUL" : "/dev/null";
process.env.AWS_CONFIG_FILE = emptyConfig;
process.env.AWS_SHARED_CREDENTIALS_FILE = emptyConfig;
for (const name of [
  "AWS_PROFILE",
  "AWS_DEFAULT_PROFILE",
  "AWS_WEB_IDENTITY_TOKEN_FILE",
  "AWS_ROLE_ARN",
  "AWS_CONTAINER_CREDENTIALS_FULL_URI",
  "AWS_CONTAINER_CREDENTIALS_RELATIVE_URI",
  "AWS_CONTAINER_AUTHORIZATION_TOKEN",
  "AWS_CONTAINER_AUTHORIZATION_TOKEN_FILE",
  "AWS_LOGIN_CACHE_DIRECTORY",
]) {
  delete process.env[name];
}

const credentials = [
  process.env.AWS_ACCESS_KEY_ID,
  process.env.AWS_SECRET_ACCESS_KEY,
  process.env.AWS_SESSION_TOKEN,
];
if (credentials.some(Boolean) && !credentials.every((value) => value?.trim())) {
  throw new Error(
    "Supply a complete temporary AWS session or leave all AWS credential variables unset.",
  );
}
