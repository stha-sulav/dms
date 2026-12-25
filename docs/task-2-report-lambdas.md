# Task 2 report export and failure handling

## Audit of the supplied handlers

The references in this table use the original line numbers from the supplied `aws/dms-report-export/index.mjs` (export) and `aws/dms-report-failure/index.mjs` (failure).

| Requirement | Before changes | Evidence |
| --- | --- | --- |
| Patient profile and report UUIDs | Missing | Export line 104 and failure line 42 admitted only the fixed demo patient and a demo report identifier. |
| Dynamic PostgreSQL readings | Missing | Export line 21 used a synthetic SQL `VALUES` clause. The connection already used the existing five database settings, TLS verification and timeouts at line 54. |
| Patient-specific queries and isolation | Partially implemented | Export lines 29 and 52 used a parameterized patient predicate for the fixed demo patient. Line 111 already read DynamoDB by patient and report together. |
| Stored, half-open UTC reporting period | Partially implemented | Export line 121 used the saved bounds. Lines 30 and 45 enforced inclusive start, exclusive end and a seven-day UTC duration for demo exports. |
| CSV from database readings | Partially implemented | Export line 31 emitted the existing header, CRLF records and header-only output from synthetic query results. It had no escaping or deterministic tie-breaker. |
| Private S3 storage | Implemented in the handler | Export line 126 used the reports prefix, sent no public ACL and used a create-only write. Bucket policy and public-access settings require AWS verification. |
| Conditional DynamoDB transitions | Partially implemented | Export line 145 guarded Processing → Ready by demo flag and stored range. Failure line 50 guarded Processing → Failed by demo flag. |
| Duplicate messages | Partially implemented | Export lines 118 and 130 skipped terminal requests and matched existing S3 bytes by SHA-256. Failure line 67 preserved demo terminal states. A Failed state winning during an export update still caused a retry. |
| Live and demo execution modes | Partially implemented | Export lines 75 and 179 and failure line 21 supported demo checks and demo queue work. UUID-backed queue work was missing. |
| Retry and terminal failure protection | Partially implemented | Export line 179 threw on an unsuccessful record, leaving retries to SQS. Failure lines 27 and 50 restricted terminal writes to the expected DLQ and Processing demo requests. |

The [Next.js report action](../src/features/glucose/server/glucose-report.ts) passes the authenticated patient's `patient_profiles.id` and a deterministic lowercase UUIDv8 report ID to the signed API client. The [Drizzle schema](../src/db/schema/glucose-readings.ts) uses that patient profile key and a `timestamptz` measurement time. The [glucose history repository](../src/features/glucose/server/glucose-repository.ts) uses the same half-open interval and a stable reading-ID tie-breaker. The export query reads the full report window in chronological order.

## Changes and local verification

- The [export handler](../aws/dms-report-export/index.mjs) selects the existing synthetic query or a parameterized query of `glucose_readings` using the registered patient UUID and the stored UTC bounds. Live reports sort by `measured_at` and `id`, retain the same CSV columns and CRLF format, and escape quoted, comma-containing and multiline fields.
- The [failure handler](../aws/dms-report-failure/index.mjs) applies the same ID and mode rules. Both handlers require `demo=true` for demo IDs and accept UUID pairs with `demo=false` or the attribute absent. Writes still require Processing. The exporter also checks the stored bounds when marking Ready. An overlapping Failed transition is preserved.
- The exporter retains its create-only S3 upload and matching-checksum recovery. A checksum mismatch fails the invocation. A failed job can leave a private CSV if the S3 upload completed before the terminal transition. The worker only publishes `fileKey` on a successful Ready transition.
- Run the [mocked Lambda suite](../aws/report-lambdas.test.mjs) with `node --test aws/report-lambdas.test.mjs`. It uses the supplied demo events, fictional PostgreSQL rows, and [AWS and PostgreSQL test doubles](../aws/fixtures/report-lambda-mocks.mjs).

## Runtime and packaging

| Function | Environment | Existing JavaScript dependencies |
| --- | --- | --- |
| `dms-report-export` | `DB_HOST`, `DB_PORT`, `DB_NAME`, `DB_USER`, `DB_PASSWORD`. Use the existing credential delivery and trusted TLS configuration. | `pg`, `@aws-sdk/client-dynamodb`, `@aws-sdk/client-s3`. |
| `dms-report-failure` | No function-specific environment variables. | `@aws-sdk/client-dynamodb`. |

Keep each `index.mjs` at its own ZIP root with handler `index.handler`. Reuse each function's existing runtime and its package or layer dependency versions. Neither source directory includes a dependency manifest, and the root application does not install the S3 or DynamoDB client packages. Confirm how the deployed packages provide those dependencies before repackaging. The test files and fixtures are outside the Lambda ZIPs.

The existing names remain `dms-report-requests`, `dms-app-storage`, `dms-report-queue` and `dms-report-dlq`. The object key remains `task2/reports/{patientId}/{reportId}.csv`. Live activation remains with the request Lambda and SQS event source configuration.

## AWS verification before live processing

- Confirm the request Lambda registers the UUID pair with title-case `Processing`, fixed UTC bounds and the expected demo flag, then dispatches only the lookup keys. Confirm the deployed DynamoDB key schema and that replay preserves the stored range.
- Verify the existing worker role and VPC can reach PostgreSQL with verified TLS and read `glucose_readings`. Verify DynamoDB read/update, private S3 create/head, bucket controls and the existing queue grants.
- Confirm queue visibility, retry and redrive settings, and the DLQ mapping's batch size of one. Verify an exhausted fictional request becomes Failed and a stale DLQ message leaves a Ready report unchanged. Confirm the export mapping and live request toggle are still disabled until authorized.
