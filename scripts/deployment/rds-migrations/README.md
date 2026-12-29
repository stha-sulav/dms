# DMS PostgreSQL 18 migrations

Run this package manually on an authorized EC2 instance in the private RDS network, such as an instance in `Dms-app-env`. Use Node.js 26, npm, AWS CLI v2, the existing instance profile, and an independently verified RDS instance endpoint. The target is `diabetes_management` on port `5432` as `postgres` in `us-east-1`.

Place `dms-migrations.zip` and `dms-migrations.zip.sha256` in a private working directory. Use the checksum from the trusted build output. The instance needs access to Systems Manager, the npm registry or a populated npm cache, and a trusted copy of the [AWS us-east-1 CA bundle](https://docs.aws.amazon.com/AmazonRDS/latest/UserGuide/UsingWithRDS.SSL.html).

```bash
set -euo pipefail
umask 077
sha256sum --check dms-migrations.zip.sha256
mkdir dms-migrations
unzip -q dms-migrations.zip -d dms-migrations
cd dms-migrations
curl --fail --silent --show-error --location \
  --proto '=https' --proto-redir '=https' \
  https://truststore.pki.rds.amazonaws.com/us-east-1/us-east-1-bundle.pem \
  --output us-east-1-bundle.pem
export DMS_RDS_CA_FILE="$PWD/us-east-1-bundle.pem"
export DMS_RDS_HOST='<independently verified us-east-1 RDS instance endpoint>'
npm ci --omit=dev
npm run db:preflight
```

For notification rollout, preflight must show 18 application tables, ten compatible ledger entries and only `0011_notification_outbox` pending. The SQL additionally requires the existing nullable `notifications.dismissed_at` column. If the target is earlier than 0010, use the verified prior package and its original runbook first. Stop if catalog, history or access differs. The package fetches `/dms/production/database-url` through the instance role and keeps it in process memory. The runner verifies the supplied CA and hostname.

```bash
npm run db:migrate
npm run db:verify
```

Verification expects eleven migration records and 19 application tables. The migrator checks the starting catalog under the existing advisory lock and checks the resulting catalog after Drizzle commits. Capture an owner-verified snapshot and point-in-time recovery marker before applying 0011.

If the command fails or loses its connection, keep notification flags off and run preflight again. A matching 0010 baseline with exactly 0011 pending permits a retry after the cause is resolved. Eleven matching entries indicate the commit completed. Run `db:verify` before advancing. Resolve catalog or ledger mismatches with the owner. Application rollback retains both the outbox and the ledger.

## Instance role permissions

- `ssm:GetParameter` on `arn:aws:ssm:us-east-1:<account-id>:parameter/dms/production/database-url`.
- `kms:Decrypt` on the customer-managed key if the parameter uses one. Its key policy must permit the role. The AWS-managed `aws/ssm` key does not require a separate grant. [AWS Parameter Store permissions](https://docs.aws.amazon.com/systems-manager/latest/userguide/parameter-store-how-to-retrieve.html)
- If the owner stages the ZIP and checksum in `dms-app-storage`, the downloading principal needs `s3:GetObject` for those exact object keys. A customer-managed S3 encryption key also requires `kms:Decrypt`. [S3 GetObject permissions](https://docs.aws.amazon.com/AmazonS3/latest/API/API_GetObject.html)

The existing migration principal needs the usual ledger access and ownership of `public.users`, plus `REFERENCES` on `public.users.id` and `public.care_assignments.id`. See the [notification rollout](../../../docs/deployment/in-app-notifications.md) for the web and handler database privileges.
