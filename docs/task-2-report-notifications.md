# Report-ready notifications

## Audit

| Component | Existing behavior | Integration gap |
| --- | --- | --- |
| Report export | Writes the private CSV and conditionally transitions the report to Ready. | The Ready transition was already the notification publisher's input. |
| Notification publisher | Accepts Processing → Ready records from the report table's DynamoDB stream. Uses channel-specific leases and SNS message markers. Has separate demo-email and live-inbox branches. | Its demo branch could run for a real report while in demo mode. Its live branch accepted non-UUID report IDs. |
| Notification handler | Checks the configured SNS topic and write gate, reads the report, and resolves the recipient from `patient_profiles.user_id`. The PostgreSQL insert uses `ON CONFLICT (deduplication_key) DO NOTHING`. | It accepted non-UUID report IDs and checked Ready without explicitly matching the returned keys or excluding demo records. |
| Application | The inbox and header show delivered notices for the signed-in user. Mark-as-read updates require recipient ownership and preserve the first read timestamp. | `SYSTEM` notices used a generic preview and had no My Reports link. |

## Local integration

- The [publisher](../aws/dms-notification-publisher/index.mjs) restricts demo channels to synthetic identifiers. For live reports, it sends the two validated UUIDs and the event type to the inbox topic only. The existing demo email content and retry simulation remain in the demo branch.
- The [handler](../aws/dms-notification-handler/index.mjs) validates the SNS topic and both lowercase UUIDs, then requires a strongly consistent read of the matching Ready report. It accepts live records with `demo=false` or with no demo attribute. PostgreSQL resolves the owner through the profile UUID. The existing `report-ready:{patientId}:{reportId}` unique key prevents duplicate inserts if SNS redelivers a message or a publisher retries after a publish whose marker was lost.
- The [notification repository](../src/features/notifications/server/notification-repository.ts) exposes the existing key to server-side presentation code. The [preview](../src/features/notifications/notification-previews.ts) maps report-ready `SYSTEM` notices to fixed copy and the My Reports path. It sends neither stored free text nor the deduplication key to the browser. No schema migration is required.

## Runtime and outstanding deployment checks

| Function | Environment variables | Dependencies |
| --- | --- | --- |
| `dms-notification-publisher` | `PUBLISH_MODE`, with existing `demo` and `live` modes. | `@aws-sdk/client-dynamodb`, `@aws-sdk/client-sns`. |
| `dms-notification-handler` | `INBOX_TOPIC_ARN`, `ENABLE_WRITES` (keep `false`), `DB_HOST`, `DB_NAME`, `DB_USER`, `DB_PASSWORD`, optional `DB_PORT` (defaults to 5432). | `@aws-sdk/client-dynamodb`, `pg`. |

Both functions retain the `index.handler` entry point. Verify the deployed runtime and package or layer dependency versions before packaging. The supplied handlers do not include dependency manifests. The DynamoDB Streams SCP restriction and current trigger arrangement remain deferred.

Before live writes receive separate approval, verify the existing SNS and DynamoDB scopes, PostgreSQL VPC access and verified TLS, the database owner's mapping and unique key, and the handler's existing database access. Confirm the live branch publishes only to `dms-report-inbox` and the inbox topic has no email subscribers. Verify duplicate deliveries and two-account isolation with fictional patients after approval. The My Reports read permissions remain a separate [release blocker](task-2-my-reports.md#iam-and-release-blocker).

Run the mocked Lambda checks with `node --test aws/notification-lambdas.test.mjs`. The suite tests local event handling and does not invoke SNS or deliver email.
