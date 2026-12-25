# Persistent HTTPS for Dms-app-env

The single-instance Elastic Beanstalk environment in `us-east-1` serves `https://dms-app.us-east-1.elasticbeanstalk.com/` on its platform-managed Nginx. Browsers and clients must trust the DMS private root CA. Share only its public certificate with authorized demo clients and verify its SHA-256 fingerprint through a separate trusted channel before importing it. This setup requires no domain purchase, load balancer or CloudFront distribution.

The standard ZIP keeps `web: node server.js`. Its application and configuration `prebuild` hooks run as root before Beanstalk configures Nginx. They use instance-profile credentials to fetch `AWSCURRENT` and validate the exact DNS SAN, certificate purpose, key usage, validity and key match. The hook atomically installs the leaf plus server key at `/etc/dms-standard-https/server.pem` in a root-owned `0700` directory with file mode `0600`. The normal Beanstalk Nginx deployment loads the file. A failed retrieval or validation fails the deployment and leaves any existing TLS file in place. [Elastic Beanstalk platform hooks](https://docs.aws.amazon.com/elasticbeanstalk/latest/dg/platforms-linux-extend.hooks.html)

The secret, environment version, environment hostname, instance profile and subnet rules must be retained across lab sessions. A running instance can continue serving its installed certificate across a reboot. A replacement uses the same source ZIP and secret, with no dependency on an EC2 ID or public IP. The owner must resume the Learner Lab environment and dependent services when required. The browser trust store and certificate expiry also apply after a lab restart.

## Generate the certificate on Windows

Run these commands on the owner's Windows computer with Python 3.9+ and OpenSSL 3+ on `PATH`. Create the two parent directories first on encrypted storage. Use a disconnected or otherwise offline volume for the CA. Restrict both parent directories to the owner with Windows ACLs before generation. Avoid synced, shared and project directories. The script prompts locally for the CA key passphrase and writes its encrypted RSA-3072 key only under the CA directory. Back up the encrypted CA and its public certificate offline and store the passphrase separately.

```powershell
$ca = 'X:\DMS-Offline\root-ca'
$server = 'C:\DMS-Private\server-initial'
python -B scripts/deployment/generate-eb-tls.py --ca-dir $ca --server-dir $server --initialize-ca
openssl x509 -in "$ca\ca.pem" -noout -fingerprint -sha256 -enddate
openssl x509 -in "$server\server.pem" -noout -fingerprint -sha256 -enddate
```

The root is valid for five years. The SHA-256-signed, RSA-2048 leaf is valid for 180 days and has a single DNS SAN, `dms-app.us-east-1.elasticbeanstalk.com`, plus `serverAuth`, `digitalSignature`, `keyEncipherment` and `CA:FALSE`. Reusing both directories validates the existing certificate and upload payload. A missing, incomplete or expired CA/server pair must be handled explicitly. A renewal creates a new server directory under the same CA. The CA key stays offline. Keep the server-key payload in private storage and out of Git, ZIPs, build contexts, command arguments and logs.

## Create and verify the durable secret

The secret is `dms/https/elastic-beanstalk` in `us-east-1`, using the same AWS account as `Dms-app-env` and the default `aws/secretsmanager` encryption key. Use a `SecretString` with exactly these fields.

| Field | Value |
| --- | --- |
| `schemaVersion` | JSON integer `1` |
| `hostname` | `dms-app.us-east-1.elasticbeanstalk.com` |
| `certificatePem` | One leaf certificate PEM block |
| `privateKeyPem` | Matching unencrypted PKCS#8 server private key PEM block |

The dedicated root signs the leaf directly. Clients get `ca.pem` separately. The secret contains no CA key or chain field.

In the active Learner Lab session, the owner creates the secret once with an authorized identity. Save only the displayed `VersionId`. If the name already exists, check its owner, purpose and current version before using the renewal procedure. For `AccessDenied`, stop and resolve the permitted lab access before deploying. Successful access to the recovery-test secret does not verify this one. [CreateSecret](https://docs.aws.amazon.com/cli/latest/reference/secretsmanager/create-secret.html)

```powershell
aws secretsmanager create-secret --region us-east-1 --name dms/https/elastic-beanstalk --secret-string "file://$server\secret-payload.json" --query VersionId --output text --no-cli-pager
```

On the current Beanstalk EC2 host, the owner verifies `GetSecretValue` using only `LabInstanceProfile` credentials and confirms the displayed version matches the one created. Keep CLI debug logging and shell tracing off. If access fails, check the role's effective permission for this secret ARN and reachability to the regional Secrets Manager endpoint. Renewal additionally needs `PutSecretValue`. [GetSecretValue](https://docs.aws.amazon.com/cli/latest/reference/secretsmanager/get-secret-value.html)

```bash
sudo env -i PATH=/usr/sbin:/usr/bin:/sbin:/bin:/usr/local/bin AWS_CONFIG_FILE=/dev/null AWS_SHARED_CREDENTIALS_FILE=/dev/null \
  aws secretsmanager get-secret-value --region us-east-1 --secret-id dms/https/elastic-beanstalk \
  --version-stage AWSCURRENT --query VersionId --output text --no-cli-pager
```

## Deploy and check connectivity

1. Confirm the environment uses native Elastic Beanstalk process management and Nginx, and the loopback upstream is `127.0.0.1:8080`. The bundle supplies `PORT=8080`, `HOSTNAME=127.0.0.1` and the existing RDS CA path. A console override for `PORT` must agree. Retain existing Cognito, session, PostgreSQL and Task 2 settings. Confirm `aws`, `python3` and `openssl` are available on the target platform.
2. Check the source ZIP against its SHA-256 sidecar, upload only the ZIP as a new application version, and deploy it to `Dms-app-env`. Inspect Beanstalk events for a successful deployment and check `sudo nginx -t`, `sudo systemctl is-active nginx web` and `curl -fsS http://127.0.0.1/api/health` on the instance. The default proxy exposes only GET/HEAD `/api/health` on plain HTTP, redirects other GET/HEAD requests to the fixed HTTPS hostname, and returns 403 for other HTTP methods. HTTPS passes Nginx-controlled host, scheme and client headers to the app.
3. The reported security group `sg-0057be74bd9de1eba` already permits ports 80 and 443. In network ACL `acl-0619f3cd9edc98a7a`, the owner must add inbound TCP 443 for approved demo client CIDRs with higher precedence than any matching deny. Open TCP 80 to those clients only if they need HTTP redirects. Rule 5 for the temporary HTTP client grants no HTTPS access. Check the ACL association, subnet route, stateless response rules for client ephemeral ports and outbound AWS HTTPS with its return path. Verify these settings on replacement instances. Keep the app port private. [VPC network ACL rules and ephemeral ports](https://docs.aws.amazon.com/vpc/latest/userguide/custom-network-acl.html)
4. From a permitted Windows client, check the URL using `curl.exe --cacert` and the public DMS root. Copy `ca.pem` alone to each authorized demo client. After checking its fingerprint, import it to **Current User > Trusted Root Certification Authorities** if the browser uses the Windows trust store. Use the browser's own trust store where applicable. Limit the trust to authorized demo devices or profiles, and remove it when the demo ends.

```powershell
curl.exe --cacert "$ca\ca.pem" --fail --show-error https://dms-app.us-east-1.elasticbeanstalk.com/api/health
curl.exe --head http://dms-app.us-east-1.elasticbeanstalk.com/login
curl.exe -i -X POST http://dms-app.us-east-1.elasticbeanstalk.com/login
```

If port 80 is allowed, expect a 308 to the fixed HTTPS URL for the GET/HEAD check and 403 for the POST. Use an empty POST. In the trusted browser, sign in and out with synthetic identities and verify the protected dashboard, secure cookies, and HTTPS-only mutations. Use the existing [standard smoke checks](eb-standard.md#deploy-after-approval) for the configured integrations. Record the public leaf fingerprint, instance ID and health result after a redeploy, after owner-approved instance replacement and after the next lab session restart. The DNS name and leaf fingerprint should match until renewal, even if the instance ID and IP change.

## Renew or roll back

Renew at least 30 days before the leaf expires. Keep the same CA and generate a new leaf and key into a new private server directory. If the CA has fewer than 180 days remaining, plan replacement of the CA first and distribute the new public root before deploying its leaf.

```powershell
$next = 'C:\DMS-Private\server-renewal-01'
python -B scripts/deployment/generate-eb-tls.py --ca-dir $ca --server-dir $next
aws secretsmanager put-secret-value --region us-east-1 --secret-id dms/https/elastic-beanstalk --secret-string "file://$next\secret-payload.json" --query VersionId --output text --no-cli-pager
```

Redeploy the already verified HTTPS application version to run the hook and reload Nginx. Moving `AWSCURRENT` by itself only changes future fetches. Repeat the role read, external trust/health checks and fingerprint check. If a renewal is bad, use the authorized Secrets Manager rollback workflow to move `AWSCURRENT` to the last valid version, then redeploy and verify. If the application ZIP needs rollback to `dms-standard-v1`, restore the prior ingress restrictions before deploying it. That application version does not provide this HTTPS listener. Keep the TLS secret and the offline CA for recovery. [Secret version labels and rollback](https://docs.aws.amazon.com/secretsmanager/latest/userguide/whats-in-a-secret.html)

## Local checks and packaging

```powershell
python -B scripts/deployment/test-eb-standard-https.py
python -B scripts/deployment/package-eb-app.py --app artifacts/aws/dms-release-89h7md/dms-app.zip --sha256 58ff3acd4329dfbd1f5430e015dc513035d395fb7d8a1843322be4c5d262e5dc
```

The offline packaging path checks the pinned Linux standalone runtime ZIP and its sidecar, replaces its Procfile, and adds only the standard configuration and HTTPS hooks. The input is a historical build artifact. The resulting package uses native Beanstalk process management and contains no TLS credentials. The normal Docker build also packages the hooks. [Standard bundle options](eb-standard.md#build-or-package-offline)
