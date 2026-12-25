# My Reports and CSV downloads

Patients can open **My Reports** in the desktop sidebar or the mobile **More** menu. The page loads up to 20 records at a time using the patient's DynamoDB partition and sorts each page by creation time. **Refresh reports** requests a fresh page when it contains a Processing report. The page performs no automatic polling.

Each list and download request checks the current patient session and resolves `patient_profiles.id` through PostgreSQL. Pagination accepts a report UUID only and reconstructs the DynamoDB key on the server. The download endpoint takes a report UUID, rereads that patient's record, requires Ready, and compares the stored key with `task2/reports/{patientId}/{reportId}.csv`. The page receives display fields and a download indicator.

After checking access to the exact S3 object with a signed HEAD, the route issues a 60-second presigned GET with attachment and no-store response overrides. Redirects and download errors are private and non-cacheable. The signed URL grants bearer access until it expires or the signing session expires. Keep signed URLs out of logs and test evidence. AWS read requests use the existing server credential chain, HTTPS, and uncached fetches.

## IAM and release blocker

The restricted web session policy explicitly denies DynamoDB actions and allows S3 reads only under `profile-photos/`. The report request client can invoke only the existing `POST /reports` API Gateway route. The new read path uses the same credential chain and fails closed under the current policy. No permissions, environment variables, or dependencies changed. [Restricted session policy](../.platform/aws-isolation/session-policy.json)

For the direct route to work, the owner must approve effective read permissions in both the underlying role and the restricted session, including any changes to the applicable explicit denies:

| Action | Scope |
| --- | --- |
| `dynamodb:Query` and `dynamodb:GetItem` | `arn:aws:dynamodb:us-east-1:<account-id>:table/dms-report-requests`, base table only |
| `s3:GetObject` | `arn:aws:s3:::dms-app-storage/task2/reports/*`, for HEAD verification and presigned GET |

The web session invokes the report API. The report-read Lambda uses the proposed one-result list grant only after an ambiguous HEAD `403`. Confirmed absence returns `404`. A denied read for a listed object or an inconclusive check returns generic `503`. Before release, verify effective Lambda permissions and any decrypt access needed for a customer-managed KMS key by exercising the signed GET. [Proposed Lambda list grant](deployment/task-2-report-read-list-policy.json)

An alternative for owner review is to give a dedicated report-read Lambda those permissions and add two exact IAM-authorized API Gateway routes for listing and download authorization. The web session would need only those additional invoke routes. The API should bind requests to a verified patient or trusted application assertion and validate the stored key before signing.

## Verification before deployment

- Confirm the registered DynamoDB items use the actual patient profile UUID, the report UUID, UTC `createdAt` and range fields, and title-case states. Check the exporter writes `rowCount` and the expected key for Ready reports.
- Verify private bucket access and the chosen authorization path with fictional patient accounts. Confirm two different patients cannot list or download one another's reports, a Ready report downloads, and an expired link fails.
- Confirm the deployed page, redirect and S3 CSV response are uncached and that proxy and application logs exclude presigned URLs. Keep live report processing disabled until separately authorized.
