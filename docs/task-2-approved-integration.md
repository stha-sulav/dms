# Task 2 local implementation and release checklist

## Implemented contract

### Existing report generation route

`POST /reports` retains the existing IAM-authorized two-UUID request. The Next.js server action verifies the current patient and resolves the owned profile ID before signing. The request Lambda also checks the configured assumed-role ARN. All three generation Lambdas require `REPORT_PATIENT_SCOPE=synthetic` and the same nonempty `REPORT_SYNTHETIC_PATIENT_IDS` list for the pilot. Use exact lowercase patient-profile UUIDs, comma-separated with no whitespace. Only a separately approved full release may select `all`.

In live mode, an unlisted profile returns `403` and invalid scope configuration returns `503` before any DynamoDB or SQS call. Export and failure reject restricted or misconfigured work before accessing report data, leaving retries and redrive to SQS. Request dry-run and the worker read-only probes keep their existing behavior. Report replay preserves the original interval and dispatch state. Scope checks supplement the existing caller, ownership, queue and producer controls. Follow the [report-only activation and rollback steps](deployment/task-2-release.md#synthetic-only-report-generation-pilot).

| Fixed HTTP API route | Lambda | Request and successful response |
| --- | --- | --- |
| `POST /report-reads/list` | `dms-report-read` | Optional `after` report UUID. Returns at most 20 owned report summaries and an optional `next` cursor. |
| `POST /report-reads/download` | `dms-report-read` | `reportId`. Returns `url` and `expiresAt` for an owned Ready CSV with the exact expected key and successful HEAD. Confirmed absence returns `404`. |
| `POST /photo-uploads/stage` | `dms-photo-operations` | `uploadId`, `format`, `sha256`, and optional `bytesBase64`. With bytes it conditionally creates the original. With no bytes or after a conditional PUT conflict, it reconciles by HEAD and content digest. Confirmed absence returns `404` and Account can retry until expiry. |
| `POST /photo-uploads/check` | `dms-photo-operations` | `uploadId`, `format`, `sourceETag`, and optional `sourceVersion` from PostgreSQL. Returns `processing` for absent output or `verified` for the matching WebP. |
| `POST /profile-photos/read` | `dms-photo-operations` | Active `uploadId` and `format` resolved in PostgreSQL. Returns a 60-second `url` and `expiresAt`. |

Next.js uses the existing pinned Gateway origin, requires a fresh authorized session, resolves the owner itself and signs the POST with the existing restricted STS chain. Each request carries a 45-second Ed25519 assertion with issuer, audience, operation, UUID owner, issuance and expiry, and a digest of the exact raw request body. The Lambda checks the actual Gateway method and path, the Gateway IAM principal, the assertion and its body before invoking storage. The backend does not accept a patient or owner ID as an operation body field. The web process remains trusted to resolve ownership. Keep logs free of assertions, signing material, photos and presigned URLs.

Photos retain the existing 768 KiB limit. The separately validated JSON/base64 envelope allows about 1 MiB, while Account still submits the original multipart file within Next.js's existing action limit. Next.js and the photo Lambda validate actual format and decoding, with a 20-megapixel cap on the async path to match the existing resize worker. Task 1 normalization and its compatibility rules stay in place when async writes are off for an account without a photo state record.

## Settings and key rotation

| Scope | Settings |
| --- | --- |
| Elastic Beanstalk web | Existing `AWS_REGION=us-east-1`. Independently enable `TASK2_REPORT_READS_ENABLED=true` and `TASK2_ASYNC_PHOTOS_ENABLED=true`. Photo writes also require `TASK2_PHOTO_STATE_ENABLED=true`. Keep the state flag enabled after any promotion, including during write rollback. The flags default off. |
| Elastic Beanstalk signing | `TASK2_ASSERTION_KEY_ID` and `TASK2_ASSERTION_PRIVATE_KEY_B64`, the canonical single-line base64 of a PKCS#8 Ed25519 private key. No private key belongs in the repository, build input, ZIP, Lambda environment, or logs. |
| Each new Lambda | `APP_ROLE_ARN` for the approved web role, `TASK2_ASSERTION_PUBLIC_KEYS` as a JSON map from key IDs to SPKI PEM **public** keys, and its own `TASK2_API_ENABLED`. Only the literal value `true` enables its routes. |

Use a dedicated SSM SecureString parameter name per key ID and reference its ARN in the Elastic Beanstalk environment-secrets configuration. The existing host-side provisioning identity needs read access to the applicable parameter and decrypt only if its KMS key requires it. The restricted web session receives the value through the environment and gets no SSM, Secrets Manager or KMS access from this change. Beanstalk fetches the secret when bootstrapping a replacement or scale-out instance. [Elastic Beanstalk environment secrets](https://docs.aws.amazon.com/elasticbeanstalk/latest/dg/AWSHowTo.secrets.env-vars.html)

During rotation, publish both public keys to both Lambda configurations. Change the web key ID and versioned parameter ARN in one environment update and roll or refresh the web instances. Verify replacements receive the new pair, drain the older instances, and wait at least the full assertion lifetime plus clock margin before removing the old public key. For key compromise, retire the affected public key immediately and accept the loss of in-flight calls signed by it. Treat environment dumps and process diagnostics as secret access.

## Proposed IAM changes for owner approval

These are deployment instructions. The checked-in and deployed policy documents are untouched.

For the web session policy, let `routeBase` be `arn:aws:execute-api:us-east-1:018872551527:68tp2c1el7/$default/POST/`. Replace the current `execute-api:Invoke` Allow resource with `routeBase + "*"`. In the existing explicit `Deny` for `execute-api:*`, replace `NotResource` with exactly the following six full ARNs, formed by appending each suffix to `routeBase`:

- `reports`
- `report-reads/list`
- `report-reads/download`
- `photo-uploads/stage`
- `photo-uploads/check`
- `profile-photos/read`

Apply those two edits together. Allowing an exact list twice makes the compact policy 2,200 characters, above the broker and STS 2,048-character limit. The compact pair is 1,742 characters against the checked-in baseline. The explicit deny limits the effective permission to the six exact routes, including when another policy allows additional routes. Keep the other deny statements and the direct S3 boundary intact. The underlying role must also be allowed to invoke the six exact methods. Verify both plaintext and STS packed size with the owner before rollout. [STS session policy limits](https://docs.aws.amazon.com/STS/latest/APIReference/API_AssumeRole.html) · [Current session policy](../.platform/aws-isolation/session-policy.json)

| Principal | Required scope |
| --- | --- |
| Report-read runtime | `dynamodb:Query`, `dynamodb:GetItem` on `arn:aws:dynamodb:us-east-1:018872551527:table/dms-report-requests`. `s3:GetObject` on `arn:aws:s3:::dms-app-storage/task2/reports/*`. The proposed list grant accepts only full report key shapes and exactly one result. |
| Photo-operations runtime | `s3:PutObject` and `s3:GetObject` on `arn:aws:s3:::dms-app-storage/task2/originals/*`. `s3:GetObject` on `arn:aws:s3:::dms-app-storage/task2/resized/*`. The proposed list grant accepts only full original and resized photo key shapes and exactly one result. |
| API Gateway | `lambda:InvokeFunction`, granted on each target function or alias to `apigateway.amazonaws.com` with SourceArn equal to each matching fixed route ARN. |
| Resize runtime | Keep existing original object reads (including `s3:GetObjectVersion` where S3 supplies a version) and resized object writes. Keep its originals-only trigger. |

HEAD stays authoritative for positive reads and metadata. On HEAD `403`, one bounded list request uses the full server-derived key as its prefix. Only a valid, conclusive result without that exact key confirms absence. An exact match or failed or inconclusive check returns generic `503`. The resized check also uses the bounded list to detect pending output. No result is cached and a listing alone cannot authorize signing or promotion.

Use existing log permissions and verify customer-managed KMS requirements separately. Apply the proposed [report list statement](deployment/task-2-report-read-list-policy.json) and [photo list statement](deployment/task-2-photo-operations-list-policy.json) only to their intended Lambda execution identities. The photo statement replaces the prior proposed resized-only list grant. These are local proposals. The IAM patterns bound the request shape. Verified assertions and server-derived keys enforce ownership. Confirm the effective role, session, bucket and endpoint policies and SCPs. Stop activation if a shared `LabRole` would extend listing to the web session or unrelated workloads. The web-session S3 and DynamoDB restrictions and existing delete restrictions still apply.

## Migration, recovery, and rollback

Migration [0010](../drizzle/0010_profile_photo_uploads.sql) adds `profile_photo_state`, `profile_photo_uploads`, their foreign keys and checks, unique generation/ownership constraints and an expiry index. Existing users, legacy keys and Cognito attributes are untouched. The future application DB user needs SELECT, INSERT and UPDATE on the two new tables and existing access required to lock the owning user row. The migration principal needs REFERENCES on users. No DB login belongs in either new Lambda.

Newest means latest server-registered valid selection. Registration serializes on the owning user row before staging. Refresh reconciles ambiguous uploads and only promotes an unexpired, verified upload if its generation still matches. Removal advances that generation and clears the active override. Expired or mismatched attempts leave the prior photo in place. There is no background polling. Account can refresh processing state after navigation. During rollback disable async writes and keep photo state reads and the photo-read Lambda available; accounts with async state pause edits until reconciled. Accounts without state continue to use Task 1.

Use an owner-run orphan inventory with retention for terminal uploads. Recheck current and legacy references before acting, then allow for late resize events and URL expiry. Runtime code never deletes originals, resized images, DB rows, or legacy objects.

## Packaging and deployment checklist

Follow the [Task 2 release runbook](deployment/task-2-release.md) for the 0010 bundle, Lambda packaging, verification checkpoints, activation and rollback order.
