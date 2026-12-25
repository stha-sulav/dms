# Build and deploy DMS to Elastic Beanstalk

## Build from Windows

Start Docker Desktop in Linux container mode. Run this command in PowerShell from the project root with Node.js 26 installed.

```powershell
npm.cmd run build:aws
```

Docker Buildx targets `linux/amd64`. The build and verification stages use Amazon Linux 2023 with Node.js 26.14.0 copied from the official Node.js image. The public-input stages need access to the Docker registry, Amazon Linux package repositories, public npm registry, Google Fonts and the public RDS certificate trust store. The lockfile controls npm downloads. Dependency scripts, type checking, mocked tests, the Next.js build, and runtime smoke tests run with Docker networking disabled. The font stage downloads the actual files. The Next.js build serves those files to Turbopack over loopback inside its isolated build step.

The launcher copies the current `src/`, public images and fonts, and named config and deployment files into a fresh `.dms-aws-build-*` directory using an allowlist. It copies regular source files directly from disk, including uncommitted edits. Review the allowlist in `scripts/deployment/build-aws-app.mjs` when adding a new asset type or root build config. The context excludes `.env*`, Git metadata, local dependencies and build output, the local database and migration files, and existing deployment artifacts. The build uses a synthetic PostgreSQL URL solely for build-time module loading. Docker never needs AWS credentials.

The standalone smoke tests submit the production sign-in form for all four roles using synthetic Cognito and PostgreSQL fixtures. They check the authenticated dashboard and shared shell, role isolation, signed-out redirects, cookie deadlines, patient analytics, and runtime partial prefetching. The fixtures run in the verification stage outside the release bundle.

The build validates and publishes a new `artifacts/aws/dms-release-*` directory. Existing artifacts stay in place.

- `dms-app.zip` contains the standalone application, Linux dependencies, static files, public RDS CA bundle, and Procfile.
- `dms-host-bootstrap.tar.gz` contains the root installers, credential broker, systemd units, Nginx configuration, HTTPS recovery scripts and OpenSSL-based recovery.
- Each artifact has a separate `.sha256` file. Independently hash both artifacts on the owner build machine and retain the verified digests outside the release directory.

The Docker verification stage checks artifact separation, private-key exclusion, the host archive allowlist, and synthetic Nginx and application behavior. Beanstalk uses the supplied dependencies. [Node.js dependencies](https://docs.aws.amazon.com/elasticbeanstalk/latest/dg/nodejs-platform-dependencies.html)

## Check the existing environment

Use **us-east-1**, application **dms-app**, environment **Dms-app-env**. Keep the Node.js 26 AL2023 x86_64 platform, existing instance profile, and Nginx proxy.

In the environment, open **Configuration**, then edit **Updates, monitoring, and logging** and review **Environment properties**.

| Source | Properties |
| --- | --- |
| Plain text | `AWS_REGION=us-east-1`, `COGNITO_USER_POOL_ID`, `COGNITO_CLIENT_ID`, `AWS_STORAGE_BUCKET` |
| Systems Manager Parameter Store | `DATABASE_URL`, `COGNITO_CLIENT_SECRET`, `AUTH_SESSION_SECRET` |
| Platform | `PORT` |

Use each existing Parameter Store parameter ARN as its environment secret source. `AUTH_SESSION_SECRET` must contain 64 hexadecimal characters. Refresh the application server after an owner-approved parameter rotation so Beanstalk reads the new values. [Environment secrets](https://docs.aws.amazon.com/elasticbeanstalk/latest/dg/AWSHowTo.secrets.env-vars.html)

The existing EC2 instance profile must allow `ssm:GetParameter` for the three parameter ARNs and `kms:Decrypt` for their customer-managed key if applicable. At runtime the application uses the default AWS credential chain. The role needs `s3:GetObject` and `s3:PutObject` for the private `profile-photos/` prefix and the existing Cognito permissions. Sign-in and public registration use `AdminListGroupsForUser`, `AdminGetUser`, and `AdminAddUserToGroup`. The admin directory also uses `ListUsers`, `AdminEnableUser`, and `AdminDisableUser`. Keep the existing confidential client and token-authorized operations. Ask the owner to verify Learner Lab permissions for the existing role. [Parameter permissions](https://docs.aws.amazon.com/elasticbeanstalk/latest/dg/AWSHowTo.secrets.IAM-permissions.html) · [Cognito permissions](../cognito-reconciliation-and-patient-setup.md#iam-and-live-verification) · [Profile photo permissions](../profile-pictures.md)

### Report API

For report requests, set the standard runtime property `REPORT_API_URL=https://68tp2c1el7.execute-api.us-east-1.amazonaws.com/reports` and reuse `AWS_REGION=us-east-1`. The client accepts this exact HTTPS route on the HTTP API's `$default` stage. Missing or invalid report configuration disables the report request before signing or sending it. The rest of the application can start and build without `REPORT_API_URL`.

The Next.js server signs each POST for the `execute-api` service using the restricted `LabRole` session supplied to its AWS SDK. The role needs `execute-api:Invoke` for `arn:aws:execute-api:us-east-1:<account-id>:68tp2c1el7/$default/POST/reports`. See the [AWS credential isolation runbook](aws-credential-isolation.md).

### A5 temporary report verifier

Build the companion ZIP from the project root in PowerShell with Node.js 26 and the locked development dependencies already installed.

```powershell
node .\scripts\deployment\build-report-dry-run.mjs
if ($LASTEXITCODE -ne 0) { throw 'Report verifier build failed' }
node --test .\scripts\deployment\verify-report-dry-run.test.mjs
if ($LASTEXITCODE -ne 0) { throw 'Report verifier tests failed' }
Compress-Archive -LiteralPath .\artifacts\aws\report-dry-run\verify-report-dry-run.cjs -DestinationPath .\artifacts\aws\dms-report-dry-run.zip -Force
```

The ZIP contains a Node.js entry point with the A4 client, config parser and signing dependencies bundled together. It runs alongside the existing standalone deployment. Keep using `dms-app.zip` as the Elastic Beanstalk application source bundle.

After owner approval, confirm that the request Lambda still has `LIVE=false` and the SQS event source mapping is disabled. Use an approved shell account that already has permission to read the restricted cache. Place `dms-report-dry-run.zip` in that account's home directory. With Node.js 26 on the instance's `PATH`, run the following in Bash.

```bash
(
  set -eu
  verify_node="$(command -v node)"
  verify_dir="$(mktemp -d "$HOME/dms-report-dry-run.XXXXXXXX")"
  unzip -q "$HOME/dms-report-dry-run.zip" -d "$verify_dir"
  report_region="$(sudo /opt/elasticbeanstalk/bin/get-config environment -k AWS_REGION)"
  report_url="$(sudo /opt/elasticbeanstalk/bin/get-config environment -k REPORT_API_URL)"
  env -i PATH=/usr/bin:/bin HOME="$verify_dir" \
    AWS_CONFIG_FILE=/etc/dms-aws-isolation/sdk-config AWS_SHARED_CREDENTIALS_FILE=/dev/null \
    AWS_PROFILE=dms-web AWS_EC2_METADATA_DISABLED=true \
    AWS_REGION="$report_region" REPORT_API_URL="$report_url" \
    "$verify_node" "$verify_dir/verify-report-dry-run.cjs" --run
)
```

The command requires access to the instance, permission to read those two Beanstalk properties with `get-config`, permission to read the restricted credential cache, and HTTPS access to API Gateway. It checks the restricted session's report permission. Use the application workflow under `web.service` to verify the actual service boundary.

The verifier generates two synthetic lowercase UUIDs and makes one signed POST after configuration and signing succeed. It exits 0 and prints `PASS HTTP 200 DRY_RUN range=7 days writes=0 messages=0` only after the A4 client validates the response. Other outcomes exit 1 with a sanitized failure. Record the execution time in UTC for CloudWatch correlation. If the outcome is unknown, check CloudWatch before rerunning. A live response or a response indicating a write or message is a failed check.

After recording the result, remove the transferred ZIP and the specific `dms-report-dry-run.*` directory created by the command. Locally, the owner can remove the generated ZIP and the intermediate `artifacts/aws/report-dry-run/` directory.

### RDS TLS

Keep the private RDS endpoint as the hostname in `DATABASE_URL` and use `sslmode=verify-full`. The Procfile sets `DMS_RDS_CA_FILE` to the bundled `certificates/us-east-1-bundle.pem`. The PostgreSQL pool explicitly loads that CA, requires `sslmode=verify-full`, rejects URL TLS and host overrides, and removes `sslmode` before passing the URL and SSL options to `pg`. Node verifies both the certificate chain and the database hostname. The packaged server starts from its ZIP root. The local development pool still uses its existing connection string configuration. [RDS regional trust store](https://truststore.pki.rds.amazonaws.com/us-east-1/us-east-1-bundle.pem) · [node-postgres SSL options](https://node-postgres.com/features/ssl)

### HTTPS on the single instance

The package uses the existing Elastic IP `32.194.100.19`, persistent self-signed certificate with the IP SAN, and standalone upstream at `127.0.0.1:8080`. Keep TCP 80 and 443 reachable as currently configured and keep TCP 8080 private. Configure any HTTP liveness probe to use `GET /api/health`. Nginx serves that exact path on HTTP. Other HTTP requests receive a 308 to the fixed IP over HTTPS when the listener is configured. When the certificate or matching key is missing, unreadable, or expired at deployment, Nginx loads without TLS and returns 503 for those requests. The application receives authentication traffic through HTTPS with the trusted host and scheme set by Nginx. [Elastic Beanstalk reverse proxy](https://docs.aws.amazon.com/elasticbeanstalk/latest/dg/platforms-linux-extend.proxy.html) · [Platform hooks](https://docs.aws.amazon.com/elasticbeanstalk/latest/dg/platforms-linux-extend.hooks.html)

Use the [HTTPS recovery runbook](https-recovery.md) for the existing recovery secret and first-issuance rules.

## Upload and verify

1. Before cutover, verify the target AL2023 Node.js platform honors the Procfile on application and configuration deployments. The only app entry point is `/etc/dms-aws-isolation/start-web`. Without the protected launcher, the start command fails. With the launcher present, the host drop-in and broker must pass before Node starts. Verify that Beanstalk retains a reachable instance for SSM after a blocked start and cannot roll back to an ungated release. AWS documents the Procfile launch phase. Exact rollback and replacement behavior still requires live verification. [Beanstalk deployment workflow](https://docs.aws.amazon.com/elasticbeanstalk/latest/dg/platforms-linux-extend.workflow.html)
2. Confirm the instance ID in the Beanstalk environment and that SSM reaches that exact instance. Quiesce the old app and legacy certificate job before cutover. Keep public authentication unavailable until the new release passes checks. Run the [owner SSM bootstrap](#owner-ssm-bootstrap) before starting the app. On an existing prepared host, upload only the independently verified app ZIP and verify the web unit still uses the host launcher. Stop if Beanstalk removes or overrides the DMS Nginx includes during deployment, or if any privileged dispatch uses the app directory.
3. Use synthetic data to verify the running `web.service` cannot reach IMDS or read private keys, and that its restricted session denies recovery-secret access. Verify the root-owned launcher, drop-in, broker and Nginx include metadata, and confirm Nginx loads the DMS includes once. Confirm loopback application health and the public HTTP health exception. Ordinary HTTP must stay unavailable pending TLS.
4. After the live checks pass, the owner can enable recovery and confirm valid HTTPS, the fixed HTTP redirect, and synthetic sign-in after trusting the verified public certificate on the demonstration client. Repeat the startup and Nginx checks after a configuration update or reboot. An earlier application version is eligible for rollback only if it uses the protected host launcher and passes the same checks.

### Owner SSM bootstrap

Use the reviewed `scripts/deployment/eb-host-bootstrap.py` from trusted owner input, delivered through the existing SSM access. Provide the host archive through an owner-approved transfer into a protected root-only directory such as `/root/dms-release`. Supply the expected digest from the owner's independent verification record.

```bash
/usr/bin/python3 -I -B /root/dms-release/eb-host-bootstrap.py /root/dms-release/dms-host-bootstrap.tar.gz OWNER_VERIFIED_SHA256
```

The bootstrap verifies the payload before extraction, installs from protected staging, and checks the Nginx configuration. After a successful run, have Beanstalk start the approved version, or start the verified generated `web.service` if it already points to that version. The renewal job stays gated until the owner [approves recovery](https-recovery.md#build-deploy-and-bootstrap). Keep shell tracing disabled and collect status and metadata only.

## Replacement instance or Learner Lab restart

1. Confirm the new instance belongs to the Beanstalk environment, uses the approved application-only version, is reachable through SSM, and owns Elastic IP `32.194.100.19`. A fresh instance has no trusted launcher and must keep the application stopped. Check Beanstalk events for failed starts and rollback before proceeding.
2. Run the same verified bootstrap through SSM for the new instance, then start the approved app through its protected launcher. Confirm the DMS Nginx includes are loaded, HTTP health responds, and normal HTTP requests receive 503 pending TLS.
3. Verify credential and key isolation from the running web service. Enable HTTPS recovery after that check, confirm a valid backup restores without generating a new key, then confirm trusted HTTPS, the HTTP redirect and application health. A missing or unusable backup requires the [existing owner recovery procedure](https-recovery.md#initial-generation-and-explicit-replacement).

Manual intervention and temporary downtime are expected on natural replacement. If Beanstalk cannot hold a blocked replacement long enough for SSM, or restores an unprotected application version, deployment remains blocked.

## Troubleshooting and cleanup

| Symptom | Check |
| --- | --- |
| Docker or Buildx unavailable | Start Docker Desktop, check `docker version` and `docker buildx version`, and confirm the server runs Linux containers. |
| Public download fails | Check access to the public inputs listed above. The app build itself runs offline. If `src/app/layout.tsx` changes Google font families or weights, update the matching query list in `aws-build-inputs.mjs`. |
| ZIP or Sharp check fails | Read the failed build step. It checks extraction, x86-64 ELF headers, shared libraries, and an actual WebP resize before publishing. |
| Login returns 502 and Nginx reports `upstream sent too big header` | Confirm the host-installed `dms-proxy-buffers.conf` is loaded once and check for overrides. |
| Beanstalk returns 502 | Check **Events** and request logs under **Logs**. Confirm `HOSTNAME`, platform `PORT`, and the Procfile. |
| RDS connection fails | Check private connectivity, the RDS DNS name, the bundled CA, and the `DATABASE_URL` parameter mapping. Avoid printing credentials in logs. |
| Login or renew fails | Check HTTPS, forwarded host and scheme, supplied environment settings, Cognito app-client settings, and instance-role permissions. |

Buildx manages its intermediate build containers. The launcher removes its own temporary staging directory after each normal run and keeps the build cache for future runs. To inspect the sanitized input with no Docker run, use `npm.cmd run build:aws -- --prepare-only`. It prints and retains the staging path. After inspection, or after an interrupted build, remove only the specific `.dms-aws-build-*` directory created by that invocation.

Each build publishes to a new release directory. Use only a complete release with independently verified digests for both artifacts.
