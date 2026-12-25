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

Review preflight before applying migrations. The Task 2 upgrade must show 16 application tables, nine compatible ledger entries, a matching 0009 catalog and exactly `0010_profile_photo_uploads` pending. Stop if any count, hash, timestamp, catalog or privilege differs. A fresh installation is a separate operation with ten pending migrations. The package fetches `/dms/production/database-url` through the instance role and keeps it in process memory. A URL can omit `sslmode` or set it to `verify-full`. The runner enforces the supplied CA and hostname in either case.

```bash
npm run db:migrate
npm run db:verify
```

Verification expects ten migration records and the full 18-table catalog. The migrator checks the starting catalog under the session advisory lock and checks the resulting catalog after Drizzle commits. Keep other migration tools and manual schema changes outside the migration window. Capture an owner-verified snapshot and point-in-time recovery marker before applying 0010.

If the command fails or loses its connection, keep photo flags off and run preflight again. A matching 0009 baseline with exactly 0010 pending permits a retry after the cause is resolved. Ten entries and a matching 0010 baseline indicate the commit completed. Run `db:verify` and review the output before advancing. A catalog or ledger mismatch requires owner investigation. Preserve the evidence and use the approved snapshot recovery process with a separate instance if needed. Never edit the ledger or drop photo tables as an application rollback step.

## Instance role permissions

- `ssm:GetParameter` on `arn:aws:ssm:us-east-1:<account-id>:parameter/dms/production/database-url`.
- `kms:Decrypt` on the customer-managed key if the parameter uses one. Its key policy must permit the role. The AWS-managed `aws/ssm` key does not require a separate grant. [AWS Parameter Store permissions](https://docs.aws.amazon.com/systems-manager/latest/userguide/parameter-store-how-to-retrieve.html)
- If the owner stages the ZIP and checksum in `dms-app-storage`, the downloading principal needs `s3:GetObject` for those exact object keys. A customer-managed S3 encryption key also requires `kms:Decrypt`. [S3 GetObject permissions](https://docs.aws.amazon.com/AmazonS3/latest/API/API_GetObject.html)

The PostgreSQL role needs `CONNECT`, database `CREATE`, `USAGE` and `CREATE` on the relevant schemas, `USAGE` on PL/pgSQL, and ownership of tables that pending migrations alter. A pre-existing Drizzle ledger also requires read and insert access and sequence usage. For 0010 the role needs `REFERENCES` on `public.users.id`. If the web uses a dedicated role, grant it `SELECT`, `INSERT` and `UPDATE` on the two photo tables and verify the existing access required to lock the owning `users` row.
