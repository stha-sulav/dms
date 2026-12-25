# Standard Elastic Beanstalk deployment

Elastic Beanstalk runs the standalone Next.js server through the root Procfile. The application ZIP includes `server.js`, `.next` output and static assets, `public`, traced production dependencies, Linux x86-64 Sharp and libvips, and the public RDS CA for `us-east-1`. It uses the platform-managed Nginx configuration with the existing response-header buffers for authentication cookies. [Node.js platform and dependencies](https://docs.aws.amazon.com/elasticbeanstalk/latest/dg/create_deploy_nodejs.container.html) [Nginx configuration](https://docs.aws.amazon.com/elasticbeanstalk/latest/dg/platforms-linux-extend.proxy.html)

```Procfile
web: node server.js
```

The standard ZIP is configured for `Dms-app-env` and its existing hostname. Follow the [persistent HTTPS runbook](eb-standard-https.md) to create the private CA and Secrets Manager value, confirm instance-role access, and prepare network ingress before deploying this ZIP.

## Build or package offline

On an authorized build machine with Docker Buildx, `npm.cmd run build:aws` builds and verifies the AL2023 x86-64 standalone release. The output is `dms-app.zip` and `dms-app.zip.sha256` under `artifacts/aws/dms-standard-*`. The public-input stages use the approved registry, package, font and CA sources. The application build and tests run with networking disabled.

The offline command below reuses the Linux runtime from the reviewed `89h7md` application ZIP. It requires the adjacent `.zip.sha256` file and the independent digest. It verifies the source ZIP and overlays only the standard Procfile, native platform configuration and HTTPS hooks. The Linux server, application code, dependencies and assets retain their original bytes. The output is written to a new `dms-standard-*` directory next to the source ZIP.

```powershell
python -B scripts/deployment/package-eb-app.py --app artifacts/aws/dms-release-89h7md/dms-app.zip --sha256 58ff3acd4329dfbd1f5430e015dc513035d395fb7d8a1843322be4c5d262e5dc
```

## Environment properties

Set these through Elastic Beanstalk. Use the owner-approved secret configuration for sensitive values. Console settings can override the defaults included in the ZIP. [Environment options](https://docs.aws.amazon.com/elasticbeanstalk/latest/dg/ebextensions-optionsettings.html) [Environment secrets](https://docs.aws.amazon.com/elasticbeanstalk/latest/dg/AWSHowTo.secrets.env-vars.html)

| Property | Value |
| --- | --- |
| `PORT` | `8080`, supplied by the bundle. Any console override must also be `8080` to match the Nginx HTTPS upstream. |
| `HOSTNAME` | `127.0.0.1`, supplied by the bundle. |
| `AWS_REGION` | The Cognito and storage region. The current report integration requires `us-east-1`. |
| `COGNITO_USER_POOL_ID`, `COGNITO_CLIENT_ID`, `COGNITO_CLIENT_SECRET` | Existing demonstration user pool and confidential app client. |
| `AUTH_SESSION_SECRET` | The existing 32-byte session key encoded as 64 hex characters. Reuse it across instances. Changing it invalidates outstanding DMS sessions. |
| `DATABASE_URL` | Existing PostgreSQL URL for the demonstration database. Use its RDS DNS name and `sslmode=verify-full`. Percent-encode reserved characters and omit SSL and host overrides. |
| `DMS_RDS_CA_FILE` | `certificates/us-east-1-bundle.pem`, supplied by the bundle. Confirm this value when copying older environment settings. |
| `AWS_STORAGE_BUCKET` | Existing approved private bucket if demonstrating profile photos. |
| `REPORT_API_URL` | Existing approved `/reports` HTTPS endpoint if demonstrating report requests in dry-run mode. |

Retain the existing profile, professional provisioning and Task 2 feature settings. For already approved Task 2 operations, preserve `TASK2_ASSERTION_KEY_ID`, its server-side `TASK2_ASSERTION_PRIVATE_KEY_B64` secret, and the existing feature gates. Keep the Lambda `LIVE` settings false and the disabled SQS event source mappings disabled. Use resources with the expected existing schema.

## Deploy after approval

1. Verify the ZIP SHA-256 against its sidecar and upload only `dms-app.zip` as a new application version. Use a clean Node.js 26, 64-bit Amazon Linux 2023 Elastic Beanstalk environment with its default Nginx proxy. If reusing an environment that previously ran the protected release, have the owner confirm that no protected `web.service` or `nginx.service` overrides apply before switching. A new or replacement host avoids inheriting those overrides. [Supported platforms](https://docs.aws.amazon.com/elasticbeanstalk/latest/platforms/platforms-supported.html)
2. Apply the environment properties and select `/api/health` as the HTTP health check wherever the environment exposes that option. Keep the Node port private. Complete the secret, ingress and client trust steps in the [persistent HTTPS runbook](eb-standard-https.md). [Health reporting](https://docs.aws.amazon.com/elasticbeanstalk/latest/dg/using-features.healthstatus.html)
3. After `FlipApplication`, check Beanstalk health and confirm `/api/health` returns `200` through Nginx and over the demonstration URL. With demonstration identities, sign in as each role and try a different role's route. Verify PostgreSQL TLS, a scoped patient read and write, and the approved photo or report dry run if configured. Check the same startup and health path on a replacement instance before calling replacement behavior verified.

## IAM and readiness

Cognito user sign-in uses confidential-client or token authorization where required. Cognito administrative operations, S3 photo requests and IAM-authorized API Gateway calls use the installed AWS SDK's standard provider chain. With no other credential source configured, it resolves temporary credentials from the Beanstalk EC2 instance profile. Leave static AWS key environment variables and shared credential files out of the deployment. When Learner Lab provides a narrower permitted profile, scope it to the required Cognito operations and user pool, S3 photo prefix, specific API Gateway methods and routes, required secret ARNs, and platform operations. [AWS SDK credential chain](https://docs.aws.amazon.com/sdk-for-javascript/v3/developer-guide/setting-credentials-node.html) [Cognito IAM authorization](https://docs.aws.amazon.com/cognito/latest/developerguide/security_iam_service-with-iam.html)

If the permitted profile is `LabInstanceProfile` with shared `LabRole`, code on the instance can obtain that role's credentials through IMDS and exercise its full effective permissions. One process's SDK configuration and patient-level authorization do not enforce host credential isolation. There is no verified narrower profile for this environment. Use demonstration-only identities, synthetic patient records and approved lab resources. The academic demonstration can proceed after owner approval and environment validation. Production use with real patient data is **NO-GO** with this shared role and unqualified environment. [Elastic Beanstalk instance profiles](https://docs.aws.amazon.com/elasticbeanstalk/latest/dg/iam-instanceprofile.html)

## Rollback

In Elastic Beanstalk, redeploy the last verified standard version and restore its saved environment properties if they changed. Recheck HTTPS, health and sign-in. To return to the optional protected setup, use the matching protected ZIP and host archive from `npm.cmd run build:aws -- --protected`. Follow the owner-managed ingress hold and provisioning checks before routing traffic to it. A protected ZIP on a fresh host needs the matching launcher provisioned first. [Protected release and recovery](aws-elastic-beanstalk.md)
