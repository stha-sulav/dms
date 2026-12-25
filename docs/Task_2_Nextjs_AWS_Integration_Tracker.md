# Task 2 • Next.js and AWS integration tracker

Cloud-Based Diabetes Management System · CT071-3-3-DDAC · AWS Academy Learner Lab · us-east-1  
Starting record updated 22 December 2026 · Week 14 deadline [TBD] · Group [TBD]

**Start with A1.** Find the exact API route, who can call it and what the connected function does. A successful dry run alone cannot produce a downloadable report.

## Local release verification

**COMPLETE. AWS deployment remains on HOLD.** The owner verified all eight Lambda candidates in the pinned Node.js `26.15.1` Linux AMD64 image. All eight offline installs, package checksums, extracted handler probes and size checks passed. The two photo packages passed native WebP resize checks, the two PostgreSQL workers passed local layer and strict TLS checks, and all 34 packaged mocks passed. The local Beanstalk release and migration 0010 evidence remain verified. [Local release record](deployment/task-2-release-readiness.md) · [Candidate manifest](../artifacts/aws/task2-lambda-prep-owner-handoff/deployment-manifest.json) · [SHA256SUMS](../artifacts/aws/task2-lambda-prep-owner-handoff/SHA256SUMS)

The live checkboxes below stay open. Compare AWS-side layer and SDK versions, confirm Report Export's layer attachment, verify live RDS TLS and the Beanstalk host, and obtain API route, IAM and session-policy approval before live report or async photo checks. Notification Streams and CloudWatch configuration remain deferred. [Open AWS deployment gates](deployment/task-2-release-readiness.md#open-aws-deployment-gates)

## Team progress

Change `[ ]` to `[x]` after the stated check passes. Count checked items by section. Add the task ID, date, result and a screenshot or commit to the evidence log. For a blocker, record the exact missing permission or dependency and continue independent work.

| Week | Tasks | Starting count | Owner | Depends on | Finish line |
|---|---|---:|---|---|---|
| 11 | A • Deployment and API | 0/5 | [TBD] | Existing deployment | Deployed server passes dry run |
| 12 | B • Generate report | 0/6 | [TBD] | A | One request produces one private CSV |
| 12 | C • Return and download | 0/5 | [TBD] | B for live tests | Only the requesting patient can download |
| 13 | D • Profile photos | 0/5 | [TBD] | A2 and A3 | Latest successful photo survives refresh |
| 13–14 | E • Measure and improve | 0/5 | [TBD] | Baseline now, repeat after C and D | Results explain one measured change |
| 14 | F • Submit | 0/4 | [TBD] | A–E | Word report and system ZIP checked |

**30 verification tasks.** An unchecked task may already have code. Check the repository and deployed behavior before implementing it again. Week numbers follow the proposal. Routes, variable names, test counts and status codes below are suggested where the existing contract is unknown.

## Existing work to reuse

| Prior evidence | What remains |
|---|---|
| 22 Dec • You reported a successful Elastic Beanstalk deployment of dms-app.zip. | Confirm the deployed app URL [TBD], version [TBD] and signed-in workflows. |
| 21 Dec • API Gateway returned 403 on one request and 200 on another. DRY_RUN showed writes=0 and messages=0. | Verify the caller, authorization, live mode and delivery path. A queue is unconfirmed. |
| 19 Dec • DynamoDB table dms-report-requests passed sample patientId and reportId lookups. | Verify access from the application and worker roles. |
| 19 Dec • dms-report-export created. Private dms-postgres allows TCP 5432 from dms-report-lambda-sg (sg-08948001d33d19d92). | Verify the function uses that group and can read an actual fictional patient's readings. |
| 19 Dec • dms-app-storage triggered dms-photo-resize. h1.jpg.webp and h2.jpg.webp appeared at 3.6 KB and 10.9 KB. | Connect the existing profile screen and preserve legacy profile-photos/ references. |

## A • Confirm the deployed connection

- [ ] **A1** Open API Gateway → APIs → [TBD] → Routes. Record method and path [TBD], authorization [TBD] and integration target [TBD]. Open Stages → [TBD] and copy the invoke URL. Check whether it includes the stage. Inspect the target under Lambda → Functions → Code and Configuration → Triggers. Record the request fields, response, dry-run switch and any queue [TBD]. Identify who creates the DynamoDB item and who starts the worker.
- [ ] **A2** Open Elastic Beanstalk → Environments → [TBD] → Go to environment. With fictional patient A, sign in through Cognito, save a glucose reading, refresh and reopen the profile. Capture a baseline screenshot and page timing. Prepare a separate patient B.
- [ ] **A3** In the project root run the PowerShell checks below. Find the existing session helper, patient lookup, glucose page, profile upload action and deployment script. Compare the server configuration with the table below. Record the running version before editing.
- [ ] **A4** Add a server-only report client using the existing authorization method. For AWS_IAM, sign the request with AWS Signature Version 4 and the instance role. For a JWT route, send the accepted user token and verify its issuer, audience and scopes. If open, secure the route before live writes. Never send AWS credentials to the browser.
- [ ] **A5** Call the dry run through the deployed Next.js server. Confirm HTTP 200, a seven-day window, zero writes and zero messages. Match the time or request ID in CloudWatch. Repeat without required authorization and confirm rejection with no work started.

~~~powershell
Set-Location 'D:\Developer\diabities-management-system'
git status --short
npm run
git grep -n -E 'profile-photos/|task2/|DRY_RUN|reportId|patientId|glucose' -- src scripts
npm run build
~~~

Use the verified app ZIP in `artifacts/aws/dms-release-ekCI9u/` and its SHA-256 sidecar for the current candidate. Keep build and verification logs free of secrets. When AWS deployment is approved, follow the owner rollout and rollback checkpoints in the release runbook. [Release runbook](deployment/task-2-release.md)

### Server settings

Open Elastic Beanstalk → Environments → [TBD] → Configuration → Updates, monitoring, and logging → Edit → Environment properties. Match the actual code names, apply changes and verify health. Keep existing Cognito and DATABASE_URL settings private. Never use NEXT_PUBLIC_ for secrets.

| Suggested setting | Value |
|---|---|
| REPORT_API_URL | [TBD] full route from A1 |
| REPORT_TABLE | dms-report-requests |
| STORAGE_BUCKET | dms-app-storage |
| REPORT_PREFIX | task2/reports/ |
| PHOTO_ORIGINAL_PREFIX | task2/originals/ |
| PHOTO_RESIZED_PREFIX | task2/resized/ |
| Download link lifetime | [TBD] suggested 60 seconds |
| Report retention | [TBD] agree before setting expiry |

## B • Generate a seven-day glucose report

Proposed flow based on the existing gateway. Next.js calls the protected API. The accepting service saves the request and dispatches work. The worker reads RDS, writes S3 and updates DynamoDB. Reuse the actual handoff found in A1. Only one component should create and dispatch each request.

The patient glucose history page sends the authenticated patient's profile UUID and a stable report UUID through the existing signed POST. The UUID is scoped to the patient and the UTC day when the form loads. An uncertain response can be retried from the same page with the same UUID. A fresh page load on a new UTC day starts a new request. The request Lambda owns the seven-day window, from seven days before acceptance inclusive to acceptance exclusive, and owns registration and dispatch. Dry-run feedback shows the returned UTC window.

- [ ] **B1** Add **Generate 7-day report** to glucose history. Use a server action or POST /api/reports. Check the session, patient role and request origin. Resolve the internal patient ID from the verified Cognito identity. Ignore any patient ID supplied by the form. Test signed-out and staff requests.
- [ ] **B2** At acceptance, freeze the end time in UTC and subtract seven days. Include the start and exclude the end. Save patientId, reportId, rangeStart, rangeEnd, createdAt and PROCESSING in DynamoDB. Reuse one request ID on retries and conditionally insert only once. Double-click and check for one item in DynamoDB → Tables → dms-report-requests → Explore table items.
- [ ] **B3** Use the existing queue if confirmed, otherwise use asynchronous Lambda invocation from the accepting service. Send only the lookup keys. Return 202 with reportId after dispatch succeeds. Show Processing and let the patient leave. Keep live mode under server control. On confirmed dispatch failure mark FAILED. Reconcile uncertain timeouts using the same ID.
- [ ] **B4** Open Lambda → Functions → dms-report-export → Configuration → VPC. Check the RDS network and worker group. Confirm access to S3 and DynamoDB through existing network routes or endpoints. Run a fictional job through the app. Verify a parameterized, read-only PostgreSQL query filters by patient and saved time range. Compare rows with the source, including boundary timestamps.
- [ ] **B5** Write a CSV with headings, units and timestamps to task2/reports/{patientId}/{reportId}.csv in private S3. For zero readings write headings only. After the upload succeeds, save the key, completion time and READY. Verify in S3 → Buckets → dms-app-storage → Objects and DynamoDB. Replay the job and confirm one logical result.
- [ ] **B6** Test a controlled failure using a test fixture in isolation. Confirm retries stop, exhausted jobs become FAILED and a later retry can succeed. Ensure an older failure cannot overwrite READY. Check for stale PROCESSING items after a simulated interrupted handoff. Record the recovery method [TBD].

## C • My reports and private downloads

- [ ] **C1** Add **My reports** at the proposed /patient/reports page. Query DynamoDB by the current patient's partition key. Display date range, request time and status. Test the empty list and refresh after sign-in.
- [ ] **C2** Refresh only pending requests with a bounded timer or manual refresh. Stop automatic checks on completion or page exit. Show Download CSV only for Ready and a new request option for Failed.
- [ ] **C3** In GET /api/reports/[reportId]/download, verify the session again. Fetch by the current patientId and reportId. For READY only, sign the stored S3 key for a short time. Return a private, uncached redirect. Never accept a file key from the browser.
- [ ] **C4** As A, generate, leave, sign out, return and download. Verify CSV rows. Confirm the old link expires and a fresh click works while retained. Show a useful unavailable message for a missing file.
- [ ] **C5** As B, verify A's report is absent. Request A's download route using its report ID. Confirm the same unavailable response as an unknown ID, with no signed URL. Verify anonymous S3 access fails. Keep signed links out of evidence.

## D • Connect existing profile uploads

- [ ] **D1** In the existing Next.js profile action, verify ownership, file type and size [TBD]. Write each accepted photo to task2/originals/{ownerId}/{uploadId}.jpg or its validated extension. Keep the last working photo while the new upload is pending.
- [ ] **D2** Open Lambda → dms-photo-resize → Configuration → Triggers. Confirm S3 object creation only under task2/originals/. Upload through the deployed profile screen. Check for task2/resized/{ownerId}/{uploadId}.jpg.webp and a matching CloudWatch run. Confirm the output causes no loop.
- [ ] **D3** Check output availability on the server. Promote the resized reference only if the pending upload ID still matches. Keep the existing Cognito or app profile storage path [TBD]. Generate fresh private read links on demand. Refresh and sign in again.
- [ ] **D4** Upload two photos quickly and verify the newest selection wins even if the first finishes last. Remove a photo during processing and confirm it stays removed. Verify old profile-photos/ images still display.
- [ ] **D5** Simulate resize failure and confirm the prior image or default remains. Verify B cannot replace A's photo. Save before and after byte counts and one request ID.

## E • CloudWatch and performance

- [ ] **E1** Open CloudWatch → Logs → Log groups → /aws/lambda/dms-report-export and /aws/lambda/dms-photo-resize. Match START and REPORT by request ID. Record duration and maximum memory used. Use a random job reference across services. Exclude tokens, patient details, glucose values and signed URLs.
- [ ] **E2** Open CloudWatch → Metrics → All metrics. Select Lambda → By Function Name → Invocations, Errors, Duration. Select API Gateway → the deployed API → Count, Latency and available 4xx/5xx metrics. Use the same UTC period. Compare with Elastic Beanstalk health and underlying EC2 CPUUtilization. Capture chart labels, units and time window.
- [ ] **E3** Run each report case three times with fictional data. Use browser Developer Tools → Network to time the glucose page before and during jobs. Measure click to Processing separately from click to Ready. Record failed jobs as well as Lambda errors.
- [ ] **E4** Run each photo case three times. Record original and resized bytes, time to visible change and worker duration. Calculate savings as 100 × (original − resized) / original. Record median and range for each case.
- [ ] **E5** Choose one observed issue, change one setting or code path and repeat the same input. Compare latency, error rate and resource use. Explain the trade-off, sample size and any cold starts. Record no improvement if that is what the results show.

Duplicate rows per test. Keep different inputs and versions separate. Use milliseconds for times. For Lambda error rate use 100 × sum of Errors / sum of Invocations. Mark zero invocations as unavailable.

| Case | Input count or bytes | Runs 1 / 2 / 3 | Median and range | Result size or rows | Errors / attempts | Evidence |
|---|---|---|---|---|---|---|
| Report • empty, few, many | [TBD] | [TBD] | [TBD] | [TBD] | [TBD] | [TBD] |
| Photo • small, medium, large | [TBD] | [TBD] | [TBD] | [TBD] | [TBD] | [TBD] |
| Glucose page • idle, busy | [TBD] | [TBD] | [TBD] | [TBD] | [TBD] | [TBD] |
| Improvement • before, after | [TBD] | [TBD] | [TBD] | [TBD] | [TBD] | [TBD] |

## F • Evidence and submission

The marking scheme gives 10 marks for extended integration and 10 for the final report.

- [ ] **F1** Draw the deployed Task 2 architecture. Label actual API authorization, background handoff, private storage, RDS, DynamoDB and monitoring. Compare with Task 1. Explain how report and photo workers scale independently and what limits database connections.
- [ ] **F2** Capture code, AWS configuration and deployed screens. Demonstrate Generate → leave → change photo → return → download. Include matching logs, patient isolation, controlled failure and measured results from E.
- [ ] **F3** Prepare Word report within 40 pages and 4,000 words. Include cover with Problem 2, topic, project, group and members, design and implementation, results and discussion, each member's reflection on both tasks, updated workload matrix for both tasks and APA references.
- [ ] **F4** Test a clean extraction of the complete system ZIP [TBD]. Include Next.js source, both workers, any API handler, migrations, lockfiles, setup instructions and example settings. Exclude secrets and real data. Confirm the group number, adapt the brief's G1_Task_2_Final Report.docx example and submit both deliverables by Week 14. Save the submission receipt.

## Permission checks for Learner Lab

IAM roles give services permissions. Check Elastic Beanstalk → Configuration → Service access for the instance profile and Lambda → Configuration → Permissions for each execution role. LabRole was visible earlier. Actual grants [TBD]. Check only the actions used by each component.

| Caller | Required access |
|---|---|
| Next.js instance | execute-api:Invoke for an IAM route, dynamodb:Query and GetItem for owned reports, s3:GetObject for authorized reads and s3:PutObject for original uploads. Add s3:DeleteObject only for supported removal. |
| Accepting service | dynamodb:PutItem, GetItem and UpdateItem on the report table. Use lambda:InvokeFunction for direct dispatch or sqs:SendMessage for a confirmed queue. API Gateway needs permission to invoke its target Lambda. |
| Report worker | dynamodb:GetItem and UpdateItem, s3:PutObject under reports, database login and SELECT on required data, VPC network interface permissions and log writes. For SQS add ReceiveMessage, DeleteMessage and GetQueueAttributes on that queue. |
| Photo worker | s3:GetObject for originals, s3:PutObject for resized files and log writes. Allow the source bucket to invoke the function. |
| Lab operator | View resources, CloudWatch metrics and logs. For changes, use approved environment deployment, function update, route or trigger permissions and iam:PassRole when assigning a role. Record denied action and resource [TBD] for the instructor. |

Keep the bucket private and RDS private. Restrict grants to relevant routes, tables, functions and file paths. Use existing lab roles. Never paste temporary lab keys into source or screenshots.

## Budget and cleanup

- Before testing, record lab balance [TBD] and session time [TBD]. Reuse existing services. Check costs before adding a NAT gateway, paid network endpoints or extra instances.
- Limit test runs and stop polling completed jobs. Watch running EC2 and RDS hours, storage, log ingestion, API calls, database operations and Lambda runtime.
- After evidence capture, remove only identified fictional test objects and matching test rows. Preserve shared resources and coursework until grading. Agree on retention [TBD] before enabling automatic deletion.
- After grading and team approval, remove unused triggers and dedicated test infrastructure. Check separate RDS, S3, CloudWatch and network resources for ongoing charges.

## Evidence and blocker log

| Task | Owner and date | Expected vs observed | Screenshot, request ID or commit | Blocker and next action |
|---|---|---|---|---|
| A1 | [TBD] | Protected route and target [TBD] | [TBD] | Check Routes and Stages |
| Local Lambda packaging | Owner, 24 Dec 2026 | Eight verified candidates and 34 passing packaged mock tests | [Manifest](../artifacts/aws/task2-lambda-prep-owner-handoff/deployment-manifest.json) and [checksums](../artifacts/aws/task2-lambda-prep-owner-handoff/SHA256SUMS) | AWS hold. Report Export layer association remains `local-candidate`. |
| [TBD] | [TBD] | [TBD] | [TBD] | [TBD] |

Based on the Task 2 brief, marking scheme, proposed plan, AWS-first tracker and deployment updates. AWS references for implementation checks include [HTTP API IAM authorization](https://docs.aws.amazon.com/apigateway/latest/developerguide/http-api-access-control-iam.html), [S3 event triggers](https://docs.aws.amazon.com/lambda/latest/dg/with-s3.html) and [Lambda with SQS](https://docs.aws.amazon.com/lambda/latest/dg/with-sqs.html).
