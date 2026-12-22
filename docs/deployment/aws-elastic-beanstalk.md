# Build and deploy DMS to Elastic Beanstalk

## Build from Windows

Start Docker Desktop in Linux container mode. Run this command in PowerShell from the project root with Node.js 26 installed.

```powershell
npm.cmd run build:aws
```

Docker Buildx targets `linux/amd64`. The build and verification stages use Amazon Linux 2023 with Node.js 26.14.0 copied from the official Node.js image. The public-input stages need access to the Docker registry, Amazon Linux package repositories, public npm registry, Google Fonts and the public RDS certificate trust store. The lockfile controls npm downloads. Dependency scripts, type checking, mocked tests, the Next.js build, and runtime smoke tests run with Docker networking disabled. The font stage downloads the actual files. The Next.js build serves those files to Turbopack over loopback inside its isolated build step.

The launcher copies the current `src/`, public images and fonts, and named config and deployment files into a fresh `.dms-aws-build-*` directory using an allowlist. It copies regular source files directly from disk, including uncommitted edits. Review the allowlist in `scripts/deployment/build-aws-app.mjs` when adding a new asset type or root build config. The context excludes `.env*`, Git metadata, local dependencies and build output, the local database and migration files, and existing deployment artifacts. The build uses a synthetic PostgreSQL URL solely for build-time module loading. Docker never needs AWS credentials.

The standalone smoke tests submit the production sign-in form for all four roles using synthetic Cognito and PostgreSQL fixtures. They check the authenticated dashboard and shared shell, role isolation, signed-out redirects, cookie deadlines, patient analytics, and runtime partial prefetching. The fixtures run in the verification stage outside the release bundle.

The command exports these files after verification and prints the ZIP size and SHA-256 digest.

- `artifacts/aws/dms-app.zip`
- `artifacts/aws/dms-app.zip.sha256`

Check the digest before uploading.

```powershell
$expected = (Get-Content .\artifacts\aws\dms-app.zip.sha256).Split(' ')[0]
(Get-FileHash .\artifacts\aws\dms-app.zip -Algorithm SHA256).Hash -ieq $expected
```

The ZIP contains `server.js`, `package.json`, `Procfile`, `node_modules/`, `public/`, `.next/`, `.platform/`, and `certificates/` at its root. The build normalizes platform files to LF and sets executable permissions before creating the ZIP on Linux. Verification extracts the ZIP, checks its contents for credentials and private keys, checks the renewal units, and tests Nginx on loopback with a synthetic certificate. Beanstalk uses the supplied dependencies and starts the standalone server with its own `PORT`. The build rejects ZIPs over 500 MB. [Node.js dependencies](https://docs.aws.amazon.com/elasticbeanstalk/latest/dg/nodejs-platform-dependencies.html) · [Source bundle requirements](https://docs.aws.amazon.com/elasticbeanstalk/latest/dg/applications-sourcebundle.html)

## Check the existing environment

Use **us-east-1**, application **dms-app**, environment **Dms-app-env**. Keep the Node.js 26 AL2023 x86_64 platform, existing instance profile, and Nginx proxy.

In the environment, open **Configuration**, then edit **Updates, monitoring, and logging** and review **Environment properties**.

| Source | Properties |
| --- | --- |
| Plain text | `AWS_REGION=us-east-1`, `COGNITO_USER_POOL_ID`, `COGNITO_CLIENT_ID`, `AWS_STORAGE_BUCKET`, `HOSTNAME=0.0.0.0` |
| Systems Manager Parameter Store | `DATABASE_URL`, `COGNITO_CLIENT_SECRET`, `AUTH_SESSION_SECRET` |
| Platform | `PORT` |

Use each existing Parameter Store parameter ARN as its environment secret source. `AUTH_SESSION_SECRET` must contain 64 hexadecimal characters. Refresh the application server after an owner-approved parameter rotation so Beanstalk reads the new values. No additional Beanstalk environment properties are required by this package. [Environment secrets](https://docs.aws.amazon.com/elasticbeanstalk/latest/dg/AWSHowTo.secrets.env-vars.html)

The existing EC2 instance profile must allow `ssm:GetParameter` for the three parameter ARNs and `kms:Decrypt` for their customer-managed key if applicable. At runtime the application uses the default AWS credential chain. The role needs `s3:GetObject` and `s3:PutObject` for the private `profile-photos/` prefix and the existing Cognito permissions. Sign-in and public registration use `AdminListGroupsForUser`, `AdminGetUser`, and `AdminAddUserToGroup`. The admin directory also uses `ListUsers`, `AdminEnableUser`, and `AdminDisableUser`. Keep the existing confidential client and token-authorized operations. Ask the owner to verify Learner Lab permissions for the existing role. [Parameter permissions](https://docs.aws.amazon.com/elasticbeanstalk/latest/dg/AWSHowTo.secrets.IAM-permissions.html) · [Cognito permissions](../cognito-reconciliation-and-patient-setup.md#iam-and-live-verification) · [Profile photo permissions](../profile-pictures.md)

### RDS TLS

Keep the private RDS endpoint as the hostname in `DATABASE_URL` and use `sslmode=verify-full`. The Procfile sets `DMS_RDS_CA_FILE` to the bundled `certificates/us-east-1-bundle.pem`. The PostgreSQL pool explicitly loads that CA, requires `sslmode=verify-full`, rejects URL TLS and host overrides, and removes `sslmode` before passing the URL and SSL options to `pg`. Node verifies both the certificate chain and the database hostname. The packaged server starts from its ZIP root. The local development pool still uses its existing connection string configuration. [RDS regional trust store](https://truststore.pki.rds.amazonaws.com/us-east-1/us-east-1-bundle.pem) · [node-postgres SSL options](https://node-postgres.com/features/ssl)

### HTTPS on the single instance

The package uses the existing Elastic IP `32.194.100.19`, Certbot lineage of the same name, and standalone upstream at `127.0.0.1:8080`. Keep TCP 80 and 443 reachable as currently configured and keep TCP 8080 private. Configure any HTTP liveness probe to use `GET /api/health`. Nginx serves that exact path and `/.well-known/acme-challenge/` on HTTP. Other HTTP requests receive a 308 to the fixed IP over HTTPS when the listener is configured. When the certificate or matching key is missing, unreadable, or expired at deployment, Nginx loads without TLS and returns 503 for those requests. The application receives authentication traffic through HTTPS with the trusted host and scheme set by Nginx. [Elastic Beanstalk reverse proxy](https://docs.aws.amazon.com/elasticbeanstalk/latest/dg/platforms-linux-extend.proxy.html) · [Platform hooks](https://docs.aws.amazon.com/elasticbeanstalk/latest/dg/platforms-linux-extend.hooks.html)

Before the first upload, save the existing manual HTTPS and HTTP ACME configurations on the instance for rollback. The bundle supplies `dms-https.conf` at the same Nginx path and adds the ACME location to Beanstalk's port 80 server. Confirm the lineage uses the webroot authenticator with `/var/www/certbot` and check for an existing timer, cron entry, or saved Certbot hooks for this lineage. Keep one renewal schedule for it and avoid hooks that stop Nginx or independently reload it. The new service owns renewal for this IP and checks three times a day. Its deploy hook tests Nginx before reloading it following a successful renewal. [Certbot renewal behavior](https://eff-certbot.readthedocs.io/en/stable/using.html#renewing-certificates)

```bash
sudo install -m 0600 /etc/nginx/conf.d/dms-https.conf /root/dms-https-before-package.conf
command -v openssl flock
sudo nginx -t
sudo /opt/certbot/bin/certbot certificates
sudo systemctl list-timers --all
```

### Nginx proxy buffers

The deployment ZIP includes `.platform/nginx/conf.d/dms-proxy-buffers.conf`. Beanstalk loads it at Nginx's `http` scope. It sets `proxy_buffer_size 32k`, `proxy_buffers 8 32k`, and `proxy_busy_buffers_size 64k` to accommodate large sign-in response headers. The HTTPS location keeps `proxy_buffering off` for streaming responses. The ZIP verification checks the extracted file, checks that each setting appears once in the loaded configuration, and passes over 20 KiB of synthetic `Set-Cookie` headers through HTTPS.

Before uploading the first bundle with this change, locate the manual buffer settings with the `nginx -T` check below. Back up any separate manual configuration and remove its three buffer directives before deployment. If the manual settings are already in `/etc/nginx/conf.d/dms-proxy-buffers.conf`, the bundle supplies the same path. Keep the three settings in that single drop-in to avoid duplicate directives or overrides.

## Upload and verify

1. In the AWS Console, select **US East (N. Virginia)** → **Elastic Beanstalk** → **Environments** → **Dms-app-env**. Record the current application version for rollback if it appears in the version list.
2. Choose **Upload and deploy**. Select `dms-app.zip`, enter a unique version label such as `dms-standalone-2026-12-22-1`, and choose **Deploy**. Wait for the deploy event to complete and the environment to return to healthy.
3. On the instance, check that Nginx and the timer are ready and place a temporary, public ACME test token. In the `nginx -T` output, confirm each of the three buffer directives appears once with the values above, under `dms-proxy-buffers.conf`, and that the HTTPS listener includes `proxy_buffering off`.

   ```bash
   sudo nginx -t
   sudo nginx -T 2>&1 | grep -E '^# configuration file |^[[:space:]]*proxy_(buffer_size|buffers|busy_buffers_size|buffering)[[:space:]]'
   sudo systemctl is-active nginx dms-https-renew.timer
   sudo systemctl list-timers --all dms-https-renew.timer
   printf 'dms-acme-probe\n' | sudo install -m 0644 /dev/stdin /var/www/certbot/.well-known/acme-challenge/dms-acme-probe
   ```

4. From Windows PowerShell, expect a 308 with a fixed `Location: https://32.194.100.19/login?probe=1`, 200 with `{"status":"ok"}` on both health checks, and 200 with `dms-acme-probe` for the challenge. Remove the temporary challenge file from the instance after verification.

   ```powershell
   curl.exe -sS -D - -o NUL -H "Host: untrusted.invalid" "http://32.194.100.19/login?probe=1"
   curl.exe -fsS http://32.194.100.19/api/health
   curl.exe -fsS https://32.194.100.19/api/health
   curl.exe -fsS http://32.194.100.19/.well-known/acme-challenge/dms-acme-probe
   ```

5. Open `https://32.194.100.19`. Verify registration, sign-in, refresh, sign-out, and role dashboards with approved synthetic accounts. Verify a read-only RDS-backed view, private profile photo upload and display, and that a signed-out request leads back to login.

## Replacement instance or Learner Lab restart

1. Confirm the new or restarted instance still owns `32.194.100.19`, can answer the HTTP ACME probe from outside the instance, and has the current bundle deployed. Keep authentication on hold until trusted HTTPS passes. The application ZIP and prebuild hooks carry no Certbot installation, certificate, private key, account key, or renewal state.
2. If needed, reinstall the existing supported Certbot 5.12.1 distribution at `/opt/certbot/bin/certbot` using the approved host setup. Use Certbot 5.4 or later for IP webroot support. If restoring a valid certificate, restore the owner's encrypted Certbot backup directly to the host. Restore the full `/etc/letsencrypt` state with root ownership, restricted private files, and the original `live/` symlinks. Keep that backup separate from the source, deployment ZIP, and logs. [Let's Encrypt IP certificate requirements](https://letsencrypt.org/2026/03/11/shorter-certs-certbot)
3. If the saved lineage is present but expired or nearing expiry, run `sudo systemctl start dms-https-renew.service` after restoring the webroot and connectivity. If there is no recoverable lineage, set `ACME_EMAIL` to the owner's operational contact on the instance and perform this one-time live issuance there. Use the exact lineage name and keep the port 80 probe available.

   ```bash
   sudo /opt/certbot/bin/certbot certonly --non-interactive --agree-tos \
     --email "${ACME_EMAIL:?Set ACME_EMAIL}" --cert-name 32.194.100.19 \
     --preferred-profile shortlived --webroot --webroot-path /var/www/certbot \
     --ip-address 32.194.100.19
   ```

4. Activate the certificate, confirm the timer, and repeat the upload verification checks. On restart after a lab shutdown, check the renewal journal and certificate expiry promptly. IP certificates last roughly six days. The timer catches up on missed schedules after boot, subject to network access and the existing Certbot lineage. Use the service for a due renewal and check its journal. If Nginx was stopped, run `sudo /etc/dms-eb-https/configure`, then `sudo nginx -t && sudo systemctl start nginx` before attempting renewal so the HTTP webroot is served.

   ```bash
   sudo /etc/dms-eb-https/configure reload
   sudo systemctl enable --now dms-https-renew.timer
   sudo systemctl list-timers --all dms-https-renew.timer
   sudo journalctl -u dms-https-renew.service -n 30 --no-pager
   sudo openssl x509 -in /etc/letsencrypt/live/32.194.100.19/fullchain.pem -noout -enddate
   ```

## Rollback and redeploy

Open **Elastic Beanstalk** → **Applications** → **dms-app** → **Application versions**. Select the previous known-good version, choose **Actions** → **Deploy**, and select **Dms-app-env**. Check events and health again. An application rollback changes the app version. Database changes are managed separately by the owner.

Prefer an earlier version that includes this HTTPS packaging. If the previous bundle predates it, the owner must restore the saved manual Nginx configuration and its associated HTTP ACME and HTTPS enforcement rules before resuming public authentication. Validate with `sudo nginx -t`, reload Nginx, and repeat the HTTP and HTTPS checks.

If the rollback bundle predates the proxy buffer drop-in, check the loaded settings before testing sign-in. Restore the documented drop-in if the settings are absent, then validate and reload Nginx.

For a later release, rerun `npm.cmd run build:aws`, check its checksum, and upload the newly generated ZIP with a new version label. The command updates the two app files after a successful build. It leaves migration packages alone. [Deploying application versions](https://docs.aws.amazon.com/elasticbeanstalk/latest/dg/using-features.deploy-existing-version.html)

## Troubleshooting and cleanup

| Symptom | Check |
| --- | --- |
| Docker or Buildx unavailable | Start Docker Desktop, check `docker version` and `docker buildx version`, and confirm the server runs Linux containers. |
| Public download fails | Check access to the public inputs listed above. The app build itself runs offline. If `src/app/layout.tsx` changes Google font families or weights, update the matching query list in `aws-build-inputs.mjs`. |
| ZIP or Sharp check fails | Read the failed build step. It checks extraction, x86-64 ELF headers, shared libraries, and an actual WebP resize before publishing. |
| Login returns 502 and Nginx reports `upstream sent too big header` | Verify that the deployed ZIP contains `dms-proxy-buffers.conf` and use the upload verification commands to check the active settings and look for overrides. |
| Beanstalk returns 502 | Check **Events** and request logs under **Logs**. Confirm `HOSTNAME`, platform `PORT`, and the Procfile. |
| RDS connection fails | Check private connectivity, the RDS DNS name, the bundled CA, and the `DATABASE_URL` parameter mapping. Avoid printing credentials in logs. |
| Login or renew fails | Check HTTPS, forwarded host and scheme, supplied environment settings, Cognito app-client settings, and instance-role permissions. |

Buildx manages its intermediate build containers. The launcher removes its own temporary staging directory after each normal run and keeps the build cache for future runs. To inspect the sanitized input with no Docker run, use `npm.cmd run build:aws -- --prepare-only`. It prints and retains the staging path. After inspection, or after an interrupted build, remove only the specific `.dms-aws-build-*` directory created by that invocation.

If a forced stop left `artifacts/aws/.dms-app-publish-lock`, remove that empty directory once you confirm no build is publishing. Rerun the build and check the ZIP digest before uploading.
