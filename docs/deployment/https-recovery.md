# DMS self-signed HTTPS recovery

DMS uses one persistent self-signed RSA-2048 certificate with SHA-256, a 365-day lifetime, and the IP SAN `32.194.100.19`. Nginx terminates TLS on the existing single-instance Beanstalk environment. The owner runs AWS steps in the Learner Lab. The existing Secrets Manager recovery secret stores the certificate and private key in `AWSCURRENT`. The application session remains explicitly denied access to the secret.

## Configure and approve recovery

1. Verify both artifacts and complete the [SSM host bootstrap and live isolation checks](aws-elastic-beanstalk.md#upload-and-verify). Confirm the instance owns the EIP, ports 80 and 443 are reachable, port 8080 is private, the clock is accurate, and the host can reach AWS and the AL2023 repositories. The host uses system Python, OpenSSL and AWS CLI v2.
2. With metadata only, verify the existing recovery secret is accessible to the instance profile, including describing and listing versions, reading and writing the value, and updating stages. Retain existing KMS permissions as applicable. Confirm `ec2:DescribeAddresses` is allowed. AWS-managed rotation stays disabled. Keep secret values and private keys out of shell output, evidence and application configuration.
3. After verifying key and credential isolation in the actual `web.service`, approve the root recovery service. This permits restore and backup checks.

   ```bash
   sudo install -o root -g root -m 0600 /dev/null /etc/dms-eb-https/private/recovery-approved
   sudo systemctl start --no-block dms-https-renew.service
   ```

## Initial generation and explicit replacement

Initial generation requires confirmed absent local and backup material. For a confirmed first deployment, the owner can approve exactly one generation.

```bash
printf '%s\n' GENERATE_SELF_SIGNED_ONCE |
  sudo install -o root -g root -m 0600 /dev/stdin /etc/dms-eb-https/private/generate-self-signed
sudo systemctl start --no-block dms-https-renew.service
```

An expired, invalid, or legacy backup counts as existing material. To deliberately replace it, or rotate a still-valid certificate, use the exact current version ID from Secrets Manager metadata. Use `none` only when the secret is confirmed empty and local certificate evidence exists.

```bash
printf '%s\n' 'REPLACE OWNER_VERIFIED_AWSCURRENT_VERSION_ID' |
  sudo install -o root -g root -m 0600 /dev/stdin /etc/dms-eb-https/private/replace-self-signed
sudo systemctl start --no-block dms-https-renew.service
```

The service consumes the approval before generating. It validates the candidate, installs it through the atomic Nginx activation, and promotes a new secret version only against the expected current version. A saved pending candidate retries with the same key after a backup or Nginx failure. If the current version changes concurrently, the candidate expires, or initial reservation is interrupted before a candidate is saved, inspect redacted status and version labels before approving another action. Leave the old secret versions and root-only pending material available for owner recovery. A previously issued public certificate requires explicit replacement approval before migrating the existing backup.

## Verify and replace an instance

The timer checks every eight hours and logs when a current certificate has 30 days or less remaining. Access denial, inconsistent version metadata and transport errors block generation and publication. A still-valid local certificate can continue serving while backup access is repaired. If the local and backup certificates are both current and differ, the service keeps the local certificate and reports the mismatch. An unusable listener is disabled on expiry. HTTP health remains available, and ordinary HTTP returns 503 until TLS is active.

On natural replacement, confirm Beanstalk membership, SSM connectivity and EIP association. Repeat the trusted host bootstrap and web-service isolation checks before approving recovery on the new instance. The service restores a validated current backup without generating another key. An owner must be available for this step. [Replacement procedure](aws-elastic-beanstalk.md#replacement-instance-or-learner-lab-restart)

Use the service journal and public certificate metadata for evidence. Export only the public certificate through an owner-approved channel. Share its SHA-256 fingerprint independently and verify it before trusting it on a demonstration client. Use the verified public certificate as an explicit trust input for command-line HTTPS tests.

```powershell
curl.exe --cacert .\dms-public-cert.pem -fsS https://32.194.100.19/api/health
curl.exe -fsS http://32.194.100.19/api/health
curl.exe -sS -D - -o NUL http://32.194.100.19/
```

Expect HTTPS health 200, HTTP health 200 and a 308 to the fixed HTTPS origin. Browsers ordinarily warn until the public certificate is trusted by that browser or its platform. Use controlled demonstration devices and synthetic accounts. Browser support for trusting a self-signed leaf varies. Rotation changes the fingerprint and requires redistributing the verified public certificate. Keep the private key on the host and in the existing restricted backup.
