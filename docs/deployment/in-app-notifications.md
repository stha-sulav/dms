# In-app notification release

This runbook is for the owner-approved deployment in AWS Academy Learner Lab. It covers only the application notification path. Keep the five new flags off during staging. Use the dedicated publisher and handler unless the owner has separately qualified the version pins, execution permissions, and capacity isolation of the report functions.

Complete the [Linux build, Lambda runtime and read-only AWS preflight gates](in-app-notifications-release-gates.md) before enabling processing. The protected Beanstalk release consists of `dms-app.zip` and the matching `dms-host-bootstrap.tar.gz` plus their checksum sidecars. The broker policy is carried in the host archive.

```text
Beanstalk → RDS outbox → HTTP API POST /notification-events
→ dms-in-app-notification-publisher → dms-in-app-notification-events
→ dms-in-app-notification-handler → RDS notifications → existing inbox
```

## Settings

| Setting | Location | Staging value and purpose |
| --- | --- | --- |
| `DMS_NOTIFICATION_ONBOARDING_ENABLED` | Beanstalk | `false`. Capture first successful sign-in for newly created Patient, Doctor and Nutritionist accounts. |
| `DMS_NOTIFICATION_ONBOARDING_CUTOVER` | Beanstalk | Canonical UTC instant such as `2030-01-01T00:00:00.000Z`. Choose the approved rollout boundary. The Cognito creation timestamp must be at or after this instant. An existing application user receives no candidate marker. |
| `DMS_NOTIFICATION_ASSIGNMENTS_ENABLED` | Beanstalk | `false`. Capture active assignment transitions in their transaction. |
| `DMS_NOTIFICATION_DISPATCH_ENABLED` | Beanstalk | `false`. Run the leased outbox dispatcher in the Node server process. |
| `DMS_NOTIFICATION_PUBLISHER_ENABLED` | Publisher | `false`. Accept dispatch requests when enabled. |
| `DMS_NOTIFICATION_HANDLER_ENABLED` | Handler | `false`. Process messages from the application topic when enabled. |
| `DMS_NOTIFICATION_ACCOUNT_ID`, `DMS_NOTIFICATION_TOPIC_ARN` | Both Lambdas | Actual owning account and exact dedicated topic ARN. |
| `DMS_NOTIFICATION_API_ID`, `TASK2_ASSERTION_PUBLIC_KEYS` | Publisher | `68tp2c1el7` and the JSON mapping of key IDs to the approved web signing public keys. Keep the matching private key in the existing Beanstalk secret configuration. |
| `COGNITO_USER_POOL_ID`, `DB_HOST`, `DB_PORT`, `DB_NAME`, `DB_USER`, `DB_PASSWORD`, `DMS_RDS_CA_FILE` | Handler | Existing pool and approved restricted PostgreSQL login. Use the owner’s credential delivery process. Default port is `5432`. Set `DMS_RDS_CA_FILE=/var/task/us-east-1-bundle.pem`. |

The browser does not call the notification route. Beanstalk reuses the existing `AWS_REGION`, `TASK2_ASSERTION_KEY_ID` and `TASK2_ASSERTION_PRIVATE_KEY_B64` configuration. The assertion audience is `notification-dispatch`. Its subject is the opaque event UUID and the signed claims bind the route, exact request body and 45-second validity period. SNS receives only `version`, `type`, `eventId`, and `attemptId`.

For onboarding, the handler reads the roster of linked application accounts from PostgreSQL. It resolves each linked subject directly with Cognito `AdminGetUser`, verifies the returned subject and current groups, and checks that the roster still matches inside the delivery transaction. A missing or mismatched account lookup, throttling, or a roster change leaves the event retryable. A known disabled, unconfirmed, unverified or non-Admin account is ineligible. Verify that the pool supports direct lookup by subject and that the roster fits the handler's 95-second Cognito budget before enabling capture. A stale linked row with no Cognito account requires owner reconciliation before the entire event can complete. Cognito role checks and PostgreSQL writes occur in separate services. Inbox authorization checks the role again. [Cognito AdminGetUser](https://docs.aws.amazon.com/cognito-user-identity-pools/latest/APIReference/API_AdminGetUser.html)

## Read-only preflight

Use the owner’s authenticated CLI session. Use the account and region already approved for DMS. Collect sanitized output and omit integration bodies, Lambda environment variables, subscription endpoints, and credential material from evidence.

```bash
export AWS_REGION=us-east-1
api=68tp2c1el7
account=$(aws sts get-caller-identity --query Account --output text)
route_arn="arn:aws:execute-api:$AWS_REGION:$account:$api/\$default/POST/notification-events"
topic="arn:aws:sns:$AWS_REGION:$account:dms-in-app-notification-events"
publisher="arn:aws:lambda:$AWS_REGION:$account:function:dms-in-app-notification-publisher:app-notifications"
handler="arn:aws:lambda:$AWS_REGION:$account:function:dms-in-app-notification-handler:app-notifications"
publisher_function="${publisher%:app-notifications}"

aws apigatewayv2 get-routes --api-id "$api" --query 'Items[].{Route:RouteKey,Auth:AuthorizationType,Target:Target}'
aws apigatewayv2 get-stage --api-id "$api" --stage-name '$default' --query '{AutoDeploy:AutoDeploy,Deployment:DeploymentId}'
aws apigatewayv2 get-integrations --api-id "$api" --query 'Items[].{Id:IntegrationId,Target:IntegrationUri,Format:PayloadFormatVersion}'
aws sns list-subscriptions-by-topic --topic-arn "arn:aws:sns:$AWS_REGION:$account:dms-report-inbox" \
  --query 'Subscriptions[].{Protocol:Protocol,Owner:Owner,SubscriptionArn:SubscriptionArn}'
aws lambda list-aliases --function-name dms-notification-publisher --query 'Aliases[].{Name:Name,Version:FunctionVersion}'
aws lambda list-aliases --function-name dms-notification-handler --query 'Aliases[].{Name:Name,Version:FunctionVersion}'
aws cognito-idp describe-user-pool --user-pool-id "$approved_pool" \
  --query 'UserPool.{Id:Id,UsernameAttributes:UsernameAttributes,AliasAttributes:AliasAttributes}'
# Only use a known synthetic account subject. Output omits account attributes.
aws cognito-idp admin-get-user --user-pool-id "$approved_pool" --username "$synthetic_subject" \
  --query 'UserAttributes[?Name==`sub`].Value' --output json \
  | jq -e --arg sub "$synthetic_subject" '. == [$sub]' >/dev/null
```

Review the exact existing route allowlist, report Lambda targets and policies, SNS topic access and subscriptions, and the RDS, subnet, security group, and Cognito endpoint records. The dedicated handler needs RDS TLS and HTTPS access to Cognito from its Lambda subnets. Use the existing network paths. Establish that the deployment has permission to attach the approved Lambda execution identity and PostgreSQL layer and that the chosen runtime includes the required SDK clients. Stop if verified networking or scoped authorization is unavailable. Do not enable the feature based on permissions observed from an owner CLI session alone.

The protected broker policy allows the eight literal POST ARNs on API `68tp2c1el7`, stage `$default`. The explicit API Deny excludes only that API, stage and POST scope. Unlisted paths within the scope have no Allow. Before installation, compare the active policy with the corrected release and preserve approved non-API controls and each of the seven existing API routes. Verify the STS plaintext and packed limits during qualification. [Policy and IAM checks](in-app-notifications-release-gates.md#broker-and-shared-iam-role)

## Runtime access

| Identity | Required access |
| --- | --- |
| Beanstalk worker | `execute-api:Invoke` for the exact route ARN above. PostgreSQL access to read and update outbox state, insert event rows and update the onboarding marker on the application user row. |
| API Gateway | `lambda:InvokeFunction` on the publisher alias through a resource policy scoped to the route ARN and owning account. |
| Publisher | `sns:Publish` on the dedicated topic ARN. No RDS connection. |
| SNS | `lambda:InvokeFunction` on the handler alias through a resource policy scoped to the dedicated topic ARN and account. |
| Handler | Pool-scoped `cognito-idp:AdminGetUser` and `cognito-idp:AdminListGroupsForUser` for current recipient checks, plus `cognito-idp:ListUsers` for care-party username lookup. Reuse existing Lambda log and VPC permissions and private RDS TLS. The PostgreSQL login needs schema usage, reads of outbox binding and lifecycle columns, `users(id,cognito_sub)`, `patient_profiles(id,user_id)` and relevant `care_assignments` columns. Grant update of outbox `delivered_at`, `published_at`, and `last_failure` for the delivery update and row locking, insert on the named notification columns, and select on notifications `id` and `deduplication_key` for `RETURNING` and conflict handling. Verify these grants with the actual handler login before release. |

The owner needs the existing control-plane permissions for route and integration creation, function/version/alias management, `lambda:AddPermission`, and the SNS topic and subscription operations. Attaching the existing Lambda execution role requires the permitted `iam:PassRole`. The application principals do not need these deployment permissions. Check the effective policies and Learner Lab restrictions before requesting any changes.

The shared `LabRole` identifies a role. The publisher additionally requires the web assertion, and the handler requires an existing durable event and current dispatch attempt. The topic policy below denies publishing to principals other than the approved role. Verify the role's effective authorization permits `sns:Publish` to the dedicated topic only when `lambda:SourceFunctionArn` matches the unqualified publisher function ARN. The condition belongs in identity-based policy or an SCP. If another grant is broader, a narrow Allow alone leaves it in place. Any approved explicit Deny for other function contexts must be scoped to this dedicated topic so the report topics remain usable. Aliases pin versions and share the role's IAM identity. Keep processing flags off if the effective restriction is unavailable in Learner Lab. [Lambda source function ARN](https://docs.aws.amazon.com/lambda/latest/dg/permissions-source-function-arn.html)

## Packaging

Reuse the later verified publisher and handler ZIPs from `in-app-notifications-20261229T131141903955Z` and the reviewed PostgreSQL v1 layer. Both ZIPs use `index.handler`, the standard Node.js 26 Lambda runtime SDK, and x86_64. Verify the handler layer ARN and checksum before attachment. Build a new protected app ZIP and host archive from the corrected inputs. Run the protected target and use its app and host outputs together. [CloudShell handoff](../../scripts/deployment/cloudshell/README.md)

```powershell
npm.cmd run build:aws -- --protected
```

Verify the Lambda ZIPs and `SHA256SUMS`, the migration ZIP sidecar, and the Beanstalk ZIP sidecar before staging. Check both new functions import their required SDK clients in the target Node runtime, and the handler imports `pg` from the approved layer. Use the existing package and HTTPS runbooks. No HTTPS, report or photo configuration change is part of this release.

Use a fresh PostgreSQL 18 cluster inside the isolated workspace to rehearse the migration. Start it on loopback only with the synthetic superuser `dms_synthetic`. The verifier requires an empty `postgres` database and checks the server's data directory before applying any SQL. It checks the 0010 and 0011 catalogs, existing notification preservation, rollback, concurrent claims, duplicate deliveries, recipient isolation and retry exhaustion.

```powershell
node --import tsx scripts/deployment/verify-notification-postgres.mjs <workspace-cluster-path> <loopback-port>
```

## Owner-approved deployment sequence

1. Confirm the production baseline from the private EC2 host using the existing `db:verify` command from the verified migration bundle. Expect eleven compatible entries, 19 application tables, no pending migrations and an empty notification outbox. Leave migration 0011 applied. Under separate owner deployment approval, provision and verify the restricted `dms_notification_handler` login and grants before creating the handler. Use a masked password prompt and approved in-memory Lambda configuration delivery. Keep the password out of CLI arguments, shell history, files, artifacts and logs.

   Set the `psql` identifier variable `db_name` to the verified database. Use the owner’s TLS-verified session for the grants. Set `password_encryption` to `scram-sha-256` and use the masked `\password dms_notification_handler` prompt afterward. Verify effective privileges as the dedicated login, including privileges inherited from `PUBLIC`.

   ```sql
   BEGIN;
   CREATE ROLE dms_notification_handler
     LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT
     NOREPLICATION NOBYPASSRLS PASSWORD NULL;
   GRANT CONNECT ON DATABASE :"db_name" TO dms_notification_handler;
   GRANT USAGE ON SCHEMA public TO dms_notification_handler;
   GRANT SELECT (id, event_type, user_id, assignment_id, onboarding_role,
                 onboarding_name, occurred_at, attempt_id, delivered_at,
                 exhausted_at, published_at),
         UPDATE (delivered_at, published_at, last_failure)
     ON public.notification_outbox TO dms_notification_handler;
   GRANT SELECT (id, cognito_sub) ON public.users TO dms_notification_handler;
   GRANT SELECT (id, user_id) ON public.patient_profiles TO dms_notification_handler;
   GRANT SELECT (id, patient_id, provider_id, status, care_scope)
     ON public.care_assignments TO dms_notification_handler;
   GRANT INSERT (user_id, type, title, message, status, deduplication_key,
                 scheduled_at, sent_at, created_at),
         SELECT (id, deduplication_key)
     ON public.notifications TO dms_notification_handler;
   COMMIT;
   ```

2. Stage the dedicated functions with the approved existing Lambda execution role, configuration and environment settings. Use a publisher timeout of 7 seconds and a handler timeout of 120 seconds. Reuse the handler’s approved VPC subnet and security group arrangement and the approved public CA. Set both processing flags to `false`. Use non-secret configuration JSON for creation. After the handler is active, use the owner’s approved secret delivery to send the complete handler environment in memory with `DB_PASSWORD` set and the processing flag still false. Wait for the update before publishing or attaching a trigger.

   ```bash
   aws lambda create-function --cli-input-json file://publisher-create.json \
     --zip-file fileb://dms-in-app-notification-publisher.zip \
     --query '{Function:FunctionName,State:State,Version:Version}'
   aws lambda create-function --cli-input-json file://handler-create.json \
     --zip-file fileb://dms-in-app-notification-handler.zip \
     --query '{Function:FunctionName,State:State,Version:Version}'
   aws lambda wait function-active-v2 --function-name dms-in-app-notification-handler
   # Deliver the complete disabled handler environment through the approved secret procedure here.
   ```

   After credential delivery succeeds, publish and alias the disabled versions.

   ```bash
   aws lambda wait function-updated-v2 --function-name dms-in-app-notification-handler
   for function in dms-in-app-notification-publisher dms-in-app-notification-handler; do
     aws lambda wait function-active-v2 --function-name "$function"
     version=$(aws lambda publish-version --function-name "$function" --query Version --output text)
     aws lambda create-alias --function-name "$function" --name app-notifications --function-version "$version"
   done
   ```
3. Add only the new Gateway route and the dedicated SNS subscription. Set `publisher_role_arn` and `topic_admin_role_arn` to the verified stable IAM role ARNs. Use a Standard topic and the default SNS envelope. Publishing authorization comes from the verified publisher identity policy. The topic policy adds explicit resource restrictions and owner management access. The filter matches the attributes added by the publisher.

   ```bash
   aws sns create-topic --name dms-in-app-notification-events
   jq -n --arg topic "$topic" --arg publisherRole "$publisher_role_arn" --arg owner "$topic_admin_role_arn" '
     def management: ["sns:GetTopicAttributes","sns:SetTopicAttributes","sns:ListSubscriptionsByTopic","sns:Subscribe","sns:AddPermission","sns:RemovePermission","sns:DeleteTopic"];
     {Version:"2012-10-17",Statement:[
       {Sid:"DenyOtherPublishers",Effect:"Deny",Principal:"*",Action:"sns:Publish",Resource:$topic,
        Condition:{ArnNotEquals:{"aws:PrincipalArn":$publisherRole}}},
       {Sid:"DenyOtherTopicManagers",Effect:"Deny",Principal:"*",Action:management,Resource:$topic,
        Condition:{ArnNotEquals:{"aws:PrincipalArn":$owner}}},
       {Sid:"AllowOwnerTopicManagement",Effect:"Allow",Principal:{AWS:$owner},Action:management,Resource:$topic}
     ]}' > approved-in-app-topic-policy.json
   aws sns set-topic-attributes --topic-arn "$topic" --attribute-name Policy --attribute-value file://approved-in-app-topic-policy.json
   aws lambda add-permission --function-name "$handler" --statement-id dms-in-app-sns \
     --action lambda:InvokeFunction --principal sns.amazonaws.com --source-arn "$topic" --source-account "$account"
   sns_filter='{"version":[1],"type":["USER_FIRST_LOGIN","PATIENT_DOCTOR_ASSIGNED","PATIENT_NUTRITIONIST_ASSIGNED","PATIENT_DOCTOR_ASSIGNMENT_REVOKED","PATIENT_NUTRITIONIST_ASSIGNMENT_REVOKED"]}'
   aws sns subscribe --topic-arn "$topic" --protocol lambda --notification-endpoint "$handler" \
     --attributes "$(jq -cn --arg filter "$sns_filter" '{FilterPolicy:$filter,FilterPolicyScope:"MessageAttributes"}')"
   aws lambda add-permission --function-name "$publisher" --statement-id dms-in-app-gateway \
     --action lambda:InvokeFunction --principal apigateway.amazonaws.com --source-arn "$route_arn" --source-account "$account"
   integration=$(aws apigatewayv2 create-integration --api-id "$api" --integration-type AWS_PROXY \
     --integration-uri "$publisher" --integration-method POST --payload-format-version 2.0 \
     --timeout-in-millis 7500 --query IntegrationId --output text)
   aws apigatewayv2 create-route --api-id "$api" --route-key 'POST /notification-events' \
     --authorization-type AWS_IAM --target "integrations/$integration"
   ```

   If auto-deploy is disabled, review the complete stage route diff and record the current deployment ID before deploying the stage. Verify both alias policies and the SNS topic and subscription settings. Allow for SNS filter propagation before enabling the publisher.

   ```bash
   deployment=$(aws apigatewayv2 create-deployment --api-id "$api" --query DeploymentId --output text)
   aws apigatewayv2 update-stage --api-id "$api" --stage-name '$default' --deployment-id "$deployment"
   aws lambda get-policy --function-name "$publisher" --query Policy --output text
   aws lambda get-policy --function-name "$handler" --query Policy --output text
   ```
4. Install the approved broker session-policy revision through the existing owner-managed host procedure if the environment uses the broker. Deploy the packaged Beanstalk app with all three web flags off, preserving the current application environment and HTTPS settings. The normal owner artifact upload and version creation process still applies.

   ```bash
   aws s3 cp dms-app.zip "s3://$approved_release_bucket/$release_key" --only-show-errors
   aws elasticbeanstalk create-application-version --application-name "$approved_application" \
     --version-label "$new_version" --source-bundle "S3Bucket=$approved_release_bucket,S3Key=$release_key" \
     --process --query 'ApplicationVersion.Status'
   # Confirm this reports Processed before switching the environment.
   aws elasticbeanstalk describe-application-versions --application-name "$approved_application" \
     --version-labels "$new_version" --query 'ApplicationVersions[0].Status' --output text
   aws elasticbeanstalk update-environment --environment-name "$approved_environment" \
     --version-label "$new_version" \
     --option-settings \
       Namespace=aws:elasticbeanstalk:application:environment,OptionName=DMS_NOTIFICATION_ONBOARDING_ENABLED,Value=false \
       Namespace=aws:elasticbeanstalk:application:environment,OptionName=DMS_NOTIFICATION_ASSIGNMENTS_ENABLED,Value=false \
       Namespace=aws:elasticbeanstalk:application:environment,OptionName=DMS_NOTIFICATION_DISPATCH_ENABLED,Value=false \
     --query Status
   aws elasticbeanstalk wait environment-updated --environment-names "$approved_environment"
   ```
5. End deployment preparation with all five flags disabled. Compare all seven baseline routes and integrations and verify legacy report, email preference and profile-photo workflows. For separately approved activation, publish the enabled handler first, then the publisher. Record the disabled version numbers for rollback and move only the new aliases. Verify expected denial of unsigned, incorrectly scoped and body-mismatched requests before enabling dispatch.

   Use the approved in-memory environment update for each function in order. After each update succeeds, run the following with `function` set to that function’s name. Move the handler alias before updating the publisher.

   ```bash
     aws lambda wait function-updated-v2 --function-name "$function"
     version=$(aws lambda publish-version --function-name "$function" --query Version --output text)
     aws lambda update-alias --function-name "$function" --name app-notifications \
       --function-version "$version" --query FunctionVersion
   ```

   Enable dispatch first, then assignment capture and onboarding capture independently through the existing Beanstalk environment property process. Use a fixed UTC cutover for onboarding. Confirm the exact request and the inbox outcome using approved synthetic accounts only.

   ```bash
   set_web_flag() {
     aws elasticbeanstalk update-environment --environment-name "$approved_environment" \
       --option-settings "Namespace=aws:elasticbeanstalk:application:environment,OptionName=$1,Value=$2" \
       --query Status &&
     aws elasticbeanstalk wait environment-updated --environment-names "$approved_environment"
   }
   set_web_flag DMS_NOTIFICATION_DISPATCH_ENABLED true
   set_web_flag DMS_NOTIFICATION_ASSIGNMENTS_ENABLED true
   set_web_flag DMS_NOTIFICATION_ONBOARDING_CUTOVER "$approved_utc_cutover"
   set_web_flag DMS_NOTIFICATION_ONBOARDING_ENABLED true
   ```

## AWS Console staging after approval

Use the CLI deployment sequence above or the following Console paths. Use the scoped CLI commands for the two alias resource permissions and the manually controlled API stage deployment if the Console would generate broader invocation grants.

1. **RDS → Databases → approved instance**. Verify the instance, CA and recovery marker. Use the private EC2 read-only verification procedure to confirm 0011 and the catalog.
2. **Lambda → Functions → Create function → Author from scratch**. Create `dms-in-app-notification-publisher` and `dms-in-app-notification-handler` with runtime Node.js 26, x86_64 and the approved existing role. For each, open **Code → Upload from → .zip file**, choose its verified ZIP, and set **Runtime settings → Edit → Handler** to `index.handler`. Under **Configuration → General configuration**, set 7 seconds for the publisher and 120 seconds for the handler. Configure the approved environment variables with the processing flags false. Under **Configuration → VPC**, apply the approved handler subnets and security group. Under **Layers → Add a layer**, attach the exact PostgreSQL v1 ARN to the handler. Use **Versions → Publish new version**, then **Aliases → Create alias** named `app-notifications` for each numeric version.
3. **SNS → Topics → Create topic → Standard**. Use `dms-in-app-notification-events` and the reviewed access policy. Add the SNS invocation permission to the handler alias with the scoped CLI command above. In **Subscriptions → Create subscription**, select the new topic, protocol AWS Lambda and the exact handler alias ARN. Set **Subscription filter policy → Message attributes** with the five approved event types and numeric version 1. Leave raw delivery off.
4. **API Gateway → APIs → existing HTTP API → Integrations**. Use Lambda proxy with the exact publisher alias, payload format 2.0 and timeout 7500 ms. Use **Routes → Create** for `POST /notification-events`, attach the integration, and set route authorization to AWS IAM. Add the exact publisher alias permission from the CLI sequence. Review **Stages → $default** and record or create the stage deployment as appropriate.
5. **Elastic Beanstalk → Applications → approved application → Application versions → Upload**. Verify the checksum first, then upload the app ZIP under the approved version label. Install the matching protected host bootstrap using the owner host procedure. Under **Environments → approved environment → Configuration**, verify the platform and set all three web flags false in the environment properties. Deploy only the reviewed application version after the owner authorizes it. [Protected host procedure](eb-host-release-runbook.md)
6. Verify staged resources and legacy workflows with all flags disabled. After separate activation approval, publish and point the handler alias to its enabled version, then do the same for the publisher. Enable web dispatch, then assignment capture. Set the approved UTC cutover, then enable onboarding capture.

## Acceptance, rollback and recovery

- Verify all three onboarding roles with at least two linked admins and one non-admin. Confirm name, verified role, and event time. Repeat sign-in, refresh the session, and verify that older accounts produce no notices. Switch a synthetic administrator to a non-admin role and confirm onboarding notices are hidden from the inbox, bell, unread count, and mutations.
- In an approved synthetic environment, confirm both Admin subjects resolve directly, and that a linked account lookup failure leaves the entire event pending. Restore the lookup and confirm one notice per eligible Admin. Observe handler duration and Cognito throttling on the expected roster size.
- Create pending Doctor and Nutritionist assignments, activate both, then revoke one active assignment and cancel another pending assignment. Check the two intended recipients for each active transition and the absence of notifications for pending changes. Confirm unrelated accounts cannot read or dismiss the notices.
- Replay the same durable event and test an older attempt after a retry. Confirm delivery is recorded only with the recipient writes and that replay preserves read and dismissal state. With synthetic events only, pause publisher processing, resume it, and verify the worker recovers the event. Compare the new topic subscription attributes and route policies against the proposed settings. Do not rerun prior report or photo deployment acceptance.
- To roll back, disable both capture flags and the dispatcher. If needed, move the two application aliases to their disabled versions and return Beanstalk to the previous compatible application version. Keep the outbox, ledger, delivered inbox rows, read state, and dismissal state. Accepted SNS messages may be in flight, so reconcile the outbox before changing the application aliases again.
- After fixing a dependency failure, enabled dispatch automatically resumes due events. Exhausted events require owner review. Under owner authorization, use a guarded database update limited to the specific verified event UUID with `exhausted_at IS NOT NULL AND delivered_at IS NULL`. Reset `attempts` to zero; clear `attempt_id`, `published_at`, `exhausted_at` and `last_failure`; set `next_attempt_at` to the current timestamp. Keep the event UUID and the existing recipient keys. Do not replay delivered events.

A successful session can outlive a transient failure to record onboarding. The application retries on a subsequent verified request while the candidate marker remains. Recovery needs a returning session or later successful sign-in. Recipient eligibility is checked at delivery, and the Cognito response and PostgreSQL write cannot share a transaction. A role change takes effect on the next independently authorized inbox request.

For an owner-approved rollback, use the recorded version and alias values.

```bash
set_web_flag DMS_NOTIFICATION_ONBOARDING_ENABLED false
set_web_flag DMS_NOTIFICATION_ASSIGNMENTS_ENABLED false
set_web_flag DMS_NOTIFICATION_DISPATCH_ENABLED false
aws lambda update-alias --function-name dms-in-app-notification-publisher --name app-notifications \
  --function-version "$publisher_disabled_version" --query FunctionVersion
aws lambda update-alias --function-name dms-in-app-notification-handler --name app-notifications \
  --function-version "$handler_disabled_version" --query FunctionVersion
aws elasticbeanstalk update-environment --environment-name "$approved_environment" \
  --version-label "$previous_compatible_app_version" --query Status
```
