# Notification release verification

Use the protected Amazon Linux 2023 x86-64 Beanstalk build and the pinned Lambda Linux/amd64 Node.js 26 image. The owner previously used Docker Desktop and WSL 2. In the isolated Windows session, Docker and other container builders were absent from PATH, WSL returned `Wsl/E_ACCESSDENIED`, and the release record did not identify an approved remote builder. Complete the Linux gates on the owner-managed machine. [Approved build workflow](task-2-local-verification.md#1-prepare-the-windows-build-machine)

## Protected Beanstalk package

From Bash on the owner-managed isolated build machine, verify the approved Docker context and the platform before building. Use a preloaded AL2023 image. The repository build needs the reviewed public container, RPM, npm, font and CA inputs or their trusted BuildKit cache. If the cache is incomplete, populate it in the approved public-input environment before attempting an offline build.

```bash
set -euo pipefail
docker context show
docker version
docker info --format '{{.OSType}}/{{.Architecture}}'
docker buildx inspect --bootstrap
docker run --rm --pull=never --network none --platform linux/amd64 amazonlinux:2023 uname -m

context=$(node scripts/deployment/build-aws-app.mjs --prepare-only --protected)
out=$(mktemp -d "$PWD/artifacts/aws/dms-notification-protected-XXXXXX")
docker buildx build --platform linux/amd64 --progress plain \
  --target artifact-protected --output "type=local,dest=$out" \
  --file "$context/Dockerfile.aws" "$context"
(
  cd "$out"
  sha256sum -c dms-app.zip.sha256 dms-host-bootstrap.tar.gz.sha256
  unzip -tq dms-app.zip
  printf '%s\n' dms-app.zip dms-host-bootstrap.tar.gz | xargs stat -c '%n %s bytes'
  if unzip -Z1 dms-app.zip | grep -Ei '(^|/)(\.env[^/]*|\.git|\.aws|\.npmrc|artifacts|coverage|secrets?|secret-payload\.json)(/|$)|\.(key|p12|pfx|dump|backup|log)$|^(src|scripts|aws)/|^\.next/.*\.(test|spec)\.[^/]+$'; then
    exit 1
  fi
)
tar -xOzf "$out/dms-host-bootstrap.tar.gz" .platform/aws-isolation/session-policy.json \
  | diff - <(tr -d '\r' < .platform/aws-isolation/session-policy.json)
```

Expect a Linux daemon, Buildx with `linux/amd64`, and `x86_64` from the execution probe. The `artifact-protected` gate verifies Node 26.14.0 on AL2023, native Sharp, the app and authenticated dashboards, HTTPS configuration, host bootstrap and isolation. The app ZIP contains the protected Procfile. Its companion bootstrap archive contains the revised broker policy. Record both checksums and use the pair together. The existing protected environment must match the recorded `PlatformArn` and x86-64 host architecture in the read-only preflight.

## Lambda package runtime gate

Use the approved PostgreSQL layer ZIP and the packaged notification ZIPs. The staging helper checks each checksum, the Lambda entry allowlists, and source equality before preparing the tests from extracted archive contents.

```bash
set -euo pipefail
packages="$PWD/artifacts/aws/in-app-notifications-20261229T131141903955Z"
layer="$PWD/artifacts/aws/task2-lambda-prep-owner-handoff/layers/dms-postgres-layer-v1.zip"
work="$PWD/artifacts/aws/notification-runtime-linux-$(date -u +%Y%m%dT%H%M%SZ)"
python3 -B scripts/deployment/stage-notification-runtime-check.py \
  --packages "$packages" --layer "$layer" --output "$work"
image='public.ecr.aws/lambda/nodejs:26@sha256:2d58cedb1f7e8006e034aafb31cc9321dedd3ebf8d9d35d47b0ace7a236a9136'
docker image inspect --format '{{.Os}}/{{.Architecture}}' "$image"
common=(--rm --pull=never --network none --platform linux/amd64
  --entrypoint /var/lang/bin/node -w /var/task -e AWS_EC2_METADATA_DISABLED=true
  -e NODE_PATH=/opt/nodejs/node26/node_modules:/opt/nodejs/node_modules:/var/runtime/node_modules:/var/lang/lib/node_modules)
for fn in publisher handler; do
  layer_mount=()
  if [[ "$fn" == handler ]]; then
    layer_mount=(--mount "type=bind,src=$work/layer,dst=/opt,readonly")
  fi
  docker run -i "${common[@]}" "${layer_mount[@]}" \
    --mount "type=bind,src=$work/dms-in-app-notification-$fn,dst=/var/task,readonly" \
    "$image" --input-type=module - "$fn" <<'JS' | tee "$work/$fn.runtime.log"
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { X509Certificate } from 'node:crypto';
assert.equal(process.version, 'v26.15.1');
assert.equal(process.platform, 'linux');
assert.equal(process.arch, 'x64');
assert.ok(process.report.getReport().header.glibcVersionRuntime);
assert.equal(process.env.DMS_NOTIFICATION_PUBLISHER_ENABLED, undefined);
assert.equal(process.env.DMS_NOTIFICATION_HANDLER_ENABLED, undefined);
const { handler } = await import('./index.mjs');
assert.equal(typeof handler, 'function');
const publisher = process.argv[2] === 'publisher';
const sdk = publisher ? '@aws-sdk/client-sns' : '@aws-sdk/client-cognito-identity-provider';
assert.match(import.meta.resolve(sdk), /^file:\/\/\/var\/(runtime|lang)\//);
const commands = await import(sdk);
const expected = publisher
  ? ['SNSClient', 'PublishCommand']
  : ['CognitoIdentityProviderClient', 'AdminGetUserCommand',
     'AdminListGroupsForUserCommand', 'ListUsersCommand'];
for (const item of expected) assert.equal(typeof commands[item], 'function');
if (publisher) {
  assert.deepEqual(JSON.parse((await handler({})).body), { status: 'disabled' });
} else {
  assert.match(import.meta.resolve('pg'), /^file:\/\/\/opt\/nodejs\//);
  const { default: pg } = await import('pg');
  assert.equal(typeof new pg.Client().connect, 'function');
  const pem = readFileSync('us-east-1-bundle.pem', 'utf8');
  const certificates = pem.match(/-----BEGIN CERTIFICATE-----[\s\S]+?-----END CERTIFICATE-----/g);
  assert.ok(certificates?.length);
  for (const cert of certificates) assert.ok(new X509Certificate(cert).ca);
  assert.deepEqual(await handler({}), { status: 'disabled' });
}
console.log(`PASS ${process.argv[2]} ${process.version} Linux x64 runtime and dependencies`);
JS
done
docker run "${common[@]}" --mount "type=bind,src=$work/tests,dst=/var/task,readonly" \
  "$image" --test --test-reporter=tap in-app-notifications.test.mjs \
  | tee "$work/notification-tests.tap"
grep -Fx '# pass 8' "$work/notification-tests.tap"
grep -Fx '# fail 0' "$work/notification-tests.tap"
```

This image matches the approved baseline patch for existing functions. The two dedicated functions are proposed as `nodejs26.x`, x86-64, with `index.handler`. After they are staged and pinned, record the actual AWS runtime version ARN for each alias version. If it uses a different patch, qualify it with the approved matching runtime image before enabling processing. The PostgreSQL import must resolve from `/opt`, and the AWS SDK imports must resolve from the Lambda image. The test containers use disconnected networking and mount only review inputs.

## Owner read-only AWS preflight

Run from the approved Learner Lab session separately from the offline build. Set `approved_environment`, `approved_platform_arn`, `approved_pool`, `synthetic_subject`, `rds_instance_id`, `handler_sg`, `handler_subnets` and `role_arn` from the approved inventory. Use only a synthetic account subject. Leave deployment commands and acceptance invocations pending until approval.

```bash
set -euo pipefail
export AWS_REGION=us-east-1 AWS_DEFAULT_REGION=us-east-1 AWS_PAGER=
api=68tp2c1el7
account=$(aws sts get-caller-identity --query Account --output text)
route_base="arn:aws:execute-api:$AWS_REGION:$account:$api/\$default"
notification_route="$route_base/POST/notification-events"
route_names=(reports report-reads/list report-reads/download report-email/preferences
             photo-uploads/stage photo-uploads/check profile-photos/read notification-events)
post_arns=()
for path in "${route_names[@]}"; do post_arns+=("$route_base/POST/$path"); done
topic="arn:aws:sns:$AWS_REGION:$account:dms-in-app-notification-events"
publisher_fn="arn:aws:lambda:$AWS_REGION:$account:function:dms-in-app-notification-publisher"
handler_fn="arn:aws:lambda:$AWS_REGION:$account:function:dms-in-app-notification-handler"
publisher="$publisher_fn:app-notifications"
handler="$handler_fn:app-notifications"
pool_arn="arn:aws:cognito-idp:$AWS_REGION:$account:userpool/$approved_pool"

platform=$(aws elasticbeanstalk describe-environments --environment-names "$approved_environment" \
  --query 'Environments[0].PlatformArn' --output text)
test "$platform" = "$approved_platform_arn"
aws elasticbeanstalk describe-platform-version --platform-arn "$platform" \
  --query 'PlatformDescription.{OS:OperatingSystemName,Version:OperatingSystemVersion,Branch:PlatformBranchName}'
aws elasticbeanstalk describe-environment-resources --environment-name "$approved_environment" \
  --query 'EnvironmentResources.Instances[].Id'
# Set approved_eb_instance to an ID checked against the approved inventory above.
aws ec2 describe-instances --instance-ids "$approved_eb_instance" \
  --query 'Reservations[].Instances[].{Architecture:Architecture,Profile:IamInstanceProfile.Arn}'
aws apigatewayv2 get-routes --api-id "$api" \
  --query 'sort_by(Items,&RouteKey)[].{Key:RouteKey,Id:RouteId,Auth:AuthorizationType,Target:Target}'
aws apigatewayv2 get-integrations --api-id "$api" \
  --query 'sort_by(Items,&IntegrationId)[].{Id:IntegrationId,Target:IntegrationUri,Type:IntegrationType,Method:IntegrationMethod,Format:PayloadFormatVersion,Timeout:TimeoutInMillis,CredentialsRole:CredentialsArn}'
aws apigatewayv2 get-stage --api-id "$api" --stage-name '$default' \
  --query '{AutoDeploy:AutoDeploy,Deployment:DeploymentId}'
```

Expect the approved AL2023 platform ARN, `x86_64` instances and the existing profile. Save all seven existing AWS_IAM routes and their integration settings before staging. Compare them by route and integration ID afterward. Require only one new route and integration. Preserve `POST /report-email/preferences` integration `28lpxss` and its legacy publisher target. Record and compare the two report schedules, report-ready targets, legacy SNS subscription and disabled stream mapping. Verify report requests, list/download, email preferences and profile-photo workflows with approved synthetic accounts after staging.

### Cognito subject lookup and roster capacity

```bash
aws cognito-idp describe-user-pool --user-pool-id "$approved_pool" \
  --query 'UserPool.{UsernameAttributes:UsernameAttributes,AliasAttributes:AliasAttributes}'
canonical=$(
  aws cognito-idp admin-get-user --user-pool-id "$approved_pool" --username "$synthetic_subject" |
    jq -er --arg sub "$synthetic_subject" '
      select([.UserAttributes[] | select(.Name=="sub").Value] == [$sub])
      | select(.Enabled and .UserStatus=="CONFIRMED"
          and any(.UserAttributes[]; .Name=="email_verified" and .Value=="true"))
      | .Username'
)
aws cognito-idp admin-list-groups-for-user --user-pool-id "$approved_pool" \
  --username "$canonical" --query 'Groups[].GroupName' --output json |
  jq -e 'map(select(. == "ADMIN" or . == "PATIENT" or . == "DOCTOR" or . == "NUTRITIONIST")) == ["ADMIN"]' >/dev/null
unset canonical
```

Expect exit zero for a linked synthetic Admin and no account attributes in captured output. Repeat with a second known synthetic Admin. Use the read-only PostgreSQL connection below and substitute `SELECT count(*) AS linked_accounts FROM public.users WHERE cognito_sub IS NOT NULL;` for the final query to record the roster size. The handler does one direct lookup for each linked account, then reads groups for accounts that meet its account eligibility checks. It checks at most five linked subjects concurrently. Verify the owner-approved synthetic roster is representative in size, has zero unresolved accounts or throttles, and completes within the handler’s 95-second Cognito budget. The CLI check validates lookup semantics. End-to-end timing under the handler identity and subnets requires the staged handler and a new-feature acceptance run.

For a read-only capacity rehearsal, set `synthetic_roster` to a private file with one unique subject per line from the approved synthetic pool only. The CLI adds process overhead, so use this as an early capacity check and record actual Lambda timing during acceptance.

```bash
test -s "$synthetic_roster"
if grep -qvE '^[[:xdigit:]]{8}(-[[:xdigit:]]{4}){3}-[[:xdigit:]]{12}$' "$synthetic_roster"; then exit 1; fi
test "$(grep -c . "$synthetic_roster")" = "$(sort -u "$synthetic_roster" | grep -c .)"
export approved_pool AWS_MAX_ATTEMPTS=1
started=$SECONDS
if ! xargs -P5 -n1 bash -euo pipefail -c '
  account=$(aws cognito-idp admin-get-user --user-pool-id "$approved_pool" --username "$1")
  jq -e --arg sub "$1" "[.UserAttributes[] | select(.Name==\"sub\").Value] == [\$sub]" <<<"$account" >/dev/null
  if jq -e ".Enabled and .UserStatus==\"CONFIRMED\" and any(.UserAttributes[]; .Name==\"email_verified\" and .Value==\"true\")" <<<"$account" >/dev/null; then
    canonical=$(jq -er .Username <<<"$account")
    aws cognito-idp admin-list-groups-for-user --user-pool-id "$approved_pool" --username "$canonical" >/dev/null
  fi
' _ <"$synthetic_roster" 2>/dev/null; then
  printf '%s\n' 'Roster probe failed. Review lookup errors privately.' >&2
  exit 1
fi
elapsed=$((SECONDS-started))
printf 'Roster sample: %s accounts in %s seconds\n' "$(grep -c . "$synthetic_roster")" "$elapsed"
test "$elapsed" -lt 95
```

### Broker and shared IAM role

On the approved EC2 Session Manager host, compare the installed broker policy with the independently checksum-verified release archive. Set `approved_host_archive` to that staged file and `reviewed_broker_policy` on the CLI host to the reviewed standalone JSON. The commands inspect only policy data and do not refresh the broker. The simulator requires IAM simulation permission.

```bash
policy=/etc/dms-aws-isolation/session-policy.json
expected=$(printf '%s\n' "${post_arns[@]}" | jq -R . | jq -sc 'sort')
sudo jq -e --argjson routes "$expected" --arg guard "$route_base/POST/*" '
  ([.Statement[] | select(.Effect=="Allow" and .Action=="execute-api:Invoke")] | length == 1)
  and any(.Statement[]; .Effect=="Allow" and .Action=="execute-api:Invoke" and (.Resource | sort) == $routes)
  and any(.Statement[]; .Effect=="Deny" and .Action=="execute-api:*" and .NotResource == $guard)
' "$policy" >/dev/null
diff -u <(sudo jq -S . "$policy") \
  <(tar -xOzf "$approved_host_archive" .platform/aws-isolation/session-policy.json | jq -S .)
compact_bytes=$(sudo python3 -I -B -c 'import json,sys; print(len(json.dumps(json.load(open(sys.argv[1], encoding="ascii")), separators=(",", ":"), ensure_ascii=True)))' "$policy")
printf 'Compact broker policy: %s characters\n' "$compact_bytes"
test "$compact_bytes" -le 2048
```

The packaged policy has eight literal Allows and an explicit Deny outside the approved API, stage and POST method. Other POST routes within that scope are implicitly denied. The HTTP API has no resource policy. Verify the STS packed quota separately during authorized host qualification.

```bash
# On the approved CLI host, using the variables from the owner preflight above.
outside=(
  "$route_base/GET/notification-events" "$route_base/OPTIONS/notification-events"
  "${route_base%/*}/prod/POST/reports"
  "arn:aws:execute-api:$AWS_REGION:$account:anotherapi/\$default/POST/reports"
  "arn:aws:execute-api:$AWS_REGION:111122223333:$api/\$default/POST/reports"
  "arn:aws:execute-api:us-west-2:$account:$api/\$default/POST/reports"
)
aws iam simulate-custom-policy --policy-input-list "file://$reviewed_broker_policy" \
  --action-names execute-api:Invoke \
  --resource-arns "${post_arns[@]}" "$route_base/POST/unlisted" "${outside[@]}" \
  --query 'EvaluationResults[].[EvalResourceName,EvalDecision]'
aws iam simulate-custom-policy --policy-input-list "file://$reviewed_broker_policy" \
  --action-names sns:Publish lambda:InvokeFunction --resource-arns "$topic" "$handler" \
  --query 'EvaluationResults[].[EvalActionName,EvalResourceName,EvalDecision]'
aws iam list-attached-role-policies --role-name LabRole
aws iam list-role-policies --role-name LabRole
role_arn=$(aws iam get-role --role-name LabRole --query Role.Arn --output text)
aws iam get-role --role-name LabRole --query 'Role.{Arn:Arn,Boundary:PermissionsBoundary,Trust:AssumeRolePolicyDocument}'
aws iam simulate-principal-policy --policy-source-arn "$role_arn" \
  --action-names execute-api:Invoke --resource-arns "${post_arns[@]}" \
  --query 'EvaluationResults[].{Resource:EvalResourceName,Decision:EvalDecision,Missing:MissingContextValues}'
report_publisher_fn="arn:aws:lambda:$AWS_REGION:$account:function:dms-notification-publisher"
report_handler_fn="arn:aws:lambda:$AWS_REGION:$account:function:dms-notification-handler"
for caller in "$publisher_fn" "$handler_fn" "$report_publisher_fn" "$report_handler_fn"; do
  aws iam simulate-principal-policy --policy-source-arn "$role_arn" \
    --action-names sns:Publish --resource-arns "$topic" \
    --context-entries "ContextKeyName=lambda:SourceFunctionArn,ContextKeyValues=$caller,ContextKeyType=string" \
    --query 'EvaluationResults[].{Decision:EvalDecision,Missing:MissingContextValues}'
done
aws iam simulate-principal-policy --policy-source-arn "$role_arn" \
  --action-names sns:Publish --resource-arns "$topic" \
  --query 'EvaluationResults[].{Decision:EvalDecision,Missing:MissingContextValues}'
aws iam simulate-principal-policy --policy-source-arn "$role_arn" \
  --action-names cognito-idp:AdminGetUser cognito-idp:AdminListGroupsForUser cognito-idp:ListUsers \
  --resource-arns "$pool_arn" \
  --context-entries "ContextKeyName=lambda:SourceFunctionArn,ContextKeyValues=$handler_fn,ContextKeyType=string" \
  --query 'EvaluationResults[].{Action:EvalActionName,Decision:EvalDecision,Missing:MissingContextValues}'
```

Expect the eight exact POST routes allowed by the base role and broker session policy, unlisted POST paths implicitly denied, other scopes explicitly denied, and direct SNS and Lambda actions explicitly denied by the broker. The dedicated publisher alone may publish to the in-app topic. The handler needs the three pool-scoped Cognito actions.

Check escalation to existing credentials using simulations so no credential values are returned. Test both new Lambda contexts. Repeat the simulation without a source-function context where the role can assume another session. Include all actual secret copies and KMS keys after owner inventory.

```bash
for caller in "$publisher_fn" "$handler_fn"; do
  context="ContextKeyName=lambda:SourceFunctionArn,ContextKeyValues=$caller,ContextKeyType=string"
  aws iam simulate-principal-policy --policy-source-arn "$role_arn" --context-entries "$context" \
    --action-names ssm:GetParameter ssm:GetParameters ssm:GetParametersByPath \
    --resource-arns "arn:aws:ssm:$AWS_REGION:$account:parameter/dms/production/database-url" \
      "arn:aws:ssm:$AWS_REGION:$account:parameter/dms/production" \
      "arn:aws:ssm:$AWS_REGION:$account:parameter/dms" \
    --query 'EvaluationResults[].[EvalActionName,EvalResourceName,EvalDecision,MissingContextValues]'
  aws iam simulate-principal-policy --policy-source-arn "$role_arn" --context-entries "$context" \
    --action-names lambda:GetFunction lambda:GetFunctionConfiguration \
    --resource-arns "$report_publisher_fn" "${report_publisher_fn}:\$LATEST" \
      "$report_handler_fn" "${report_handler_fn}:\$LATEST" \
    --query 'EvaluationResults[].[EvalActionName,EvalResourceName,EvalDecision,MissingContextValues]'
  # Run these if inventory identifies a customer-managed key or administrative secret copy.
  if [[ -n "${approved_database_kms_arn:-}" ]]; then
    aws iam simulate-principal-policy --policy-source-arn "$role_arn" --context-entries "$context" \
      --action-names kms:Decrypt --resource-arns "$approved_database_kms_arn" \
      --query 'EvaluationResults[].[EvalActionName,EvalDecision,MissingContextValues]'
  fi
  if [[ -n "${approved_database_secret_arn:-}" ]]; then
    aws iam simulate-principal-policy --policy-source-arn "$role_arn" --context-entries "$context" \
      --action-names secretsmanager:GetSecretValue --resource-arns "$approved_database_secret_arn" \
      --query 'EvaluationResults[].[EvalActionName,EvalDecision,MissingContextValues]'
  fi
done
```

Review identity policies, applicable permission boundaries, SCPs, resource and key policies, request context and role-assumption paths. A conditional Allow cannot narrow a broader grant. Missing context or a denied simulator request leaves the result unverified. Keep staging blocked until the owner can establish the required restrictions. The dedicated SQL login limits its PostgreSQL connection, while the shared `LabRole` remains the Lambda IAM identity.

### Staged route, alias, and SNS verification

These reads require the dedicated resources to exist. Keep all five processing and capture flags off while checking them.

```bash
integration_target=$(aws apigatewayv2 get-routes --api-id "$api" \
  --query 'Items[?RouteKey==`POST /notification-events` && AuthorizationType==`AWS_IAM`].Target | [0]' --output text)
[[ "$integration_target" == integrations/* ]]
aws apigatewayv2 get-integration --api-id "$api" --integration-id "${integration_target#integrations/}" |
  jq -e --arg target "$publisher" '
    .IntegrationType=="AWS_PROXY" and .IntegrationUri==$target
    and .IntegrationMethod=="POST" and .PayloadFormatVersion=="2.0" and .TimeoutInMillis==7500'
aws apigatewayv2 get-stage --api-id "$api" --stage-name '$default' \
  --query '{AutoDeploy:AutoDeploy,Deployment:DeploymentId}'

for fn in "$publisher_fn" "$handler_fn"; do
  version=$(aws lambda get-alias --function-name "$fn" --name app-notifications --query FunctionVersion --output text)
  [[ "$version" =~ ^[1-9][0-9]*$ ]]
  aws lambda get-function-configuration --function-name "$fn" --qualifier "$version" \
    --query '{Runtime:Runtime,RuntimeVersion:RuntimeVersionConfig.RuntimeVersionArn,Architecture:Architectures,Handler:Handler,Role:Role,Timeout:Timeout,Layers:Layers[].Arn,Subnets:VpcConfig.SubnetIds,SecurityGroups:VpcConfig.SecurityGroupIds,PublisherFlag:Environment.Variables.DMS_NOTIFICATION_PUBLISHER_ENABLED,HandlerFlag:Environment.Variables.DMS_NOTIFICATION_HANDLER_ENABLED}'
done
layer_hash=$(openssl dgst -sha256 -binary <"$approved_layer_zip" | openssl base64 -A)
test "$(aws lambda get-layer-version-by-arn --arn "$approved_layer_arn" \
  --query Content.CodeSha256 --output text)" = "$layer_hash"
aws lambda get-layer-version-by-arn --arn "$approved_layer_arn" \
  --query '{ARN:LayerVersionArn,Architectures:CompatibleArchitectures,Runtimes:CompatibleRuntimes}'
verify_alias_policy() {
  aws lambda get-policy --function-name "$1" --query Policy --output text |
    jq -e --arg alias "$1" --arg svc "$2" --arg expected "$3" --arg sid "$4" --arg account "$account" '
      (.Statement | length) == 1 and any(.Statement[];
        .Sid==$sid and .Effect=="Allow" and .Resource==$alias and .Action=="lambda:InvokeFunction"
        and .Principal.Service==$svc
        and ([.Condition[] | to_entries[] | select((.key|ascii_downcase)=="aws:sourcearn").value] == [$expected])
        and ([.Condition[] | to_entries[] | select((.key|ascii_downcase)=="aws:sourceaccount").value] == [$account]))'
}
verify_alias_policy "$publisher" apigateway.amazonaws.com "$notification_route" dms-in-app-gateway
verify_alias_policy "$handler" sns.amazonaws.com "$topic" dms-in-app-sns
aws sns get-topic-attributes --topic-arn "$topic" --query 'Attributes.{ARN:TopicArn,FIFO:FifoTopic,Policy:Policy}'
subscription=$(aws sns list-subscriptions-by-topic --topic-arn "$topic" |
  jq -er --arg handler "$handler" '
    .Subscriptions as $s | select(($s|length)==1)
    | $s[] | select(.Protocol=="lambda" and .Endpoint==$handler)
    | .SubscriptionArn | select(startswith("arn:"))')
aws sns get-subscription-attributes --subscription-arn "$subscription" |
  jq -e --arg topic "$topic" '
    .Attributes | .TopicArn==$topic and .FilterPolicyScope=="MessageAttributes"
    and (.RawMessageDelivery // "false")=="false"
    and ((.FilterPolicy | fromjson) as $f |
      ($f|keys)==["type","version"] and $f.version==[1] and ($f.type|sort)==[
        "PATIENT_DOCTOR_ASSIGNED","PATIENT_DOCTOR_ASSIGNMENT_REVOKED",
        "PATIENT_NUTRITIONIST_ASSIGNED","PATIENT_NUTRITIONIST_ASSIGNMENT_REVOKED","USER_FIRST_LOGIN"])'
```

Expect the route's exact alias, IAM authorization, and payload 2.0 with a 7.5-second timeout. Expect numeric versions, `nodejs26.x`, `x86_64`, `index.handler`, the approved role, and relevant processing flags false. The publisher timeout is 7 seconds. The handler timeout is 120 seconds and its only layer is the approved PostgreSQL v1 ARN. Compare the Standard topic policy with the three reviewed statements in the deployment runbook. Confirm exactly one Lambda subscription with the five approved event types and version number 1. Existing report targets and subscriptions must match their recorded baseline.

### RDS TLS and grants

```bash
aws rds describe-db-instances --db-instance-identifier "$rds_instance_id" \
  --query 'DBInstances[0].{Engine:Engine,Status:DBInstanceStatus,Public:PubliclyAccessible,Endpoint:Endpoint,VPC:DBSubnetGroup.VpcId,Groups:VpcSecurityGroups[].VpcSecurityGroupId,CA:CACertificateIdentifier,ParameterGroups:DBParameterGroups[].DBParameterGroupName}'
aws ec2 describe-subnets --subnet-ids "${handler_subnets[@]}" \
  --query 'Subnets[].{Subnet:SubnetId,VPC:VpcId,Zone:AvailabilityZone}'
aws ec2 describe-security-groups --group-ids "$handler_sg" "${rds_security_groups[@]}" \
  --query 'SecurityGroups[].{Id:GroupId,VPC:VpcId,Ingress:IpPermissions,Egress:IpPermissionsEgress}'
aws ec2 describe-route-tables --filters "Name=vpc-id,Values=$approved_vpc" \
  --query 'RouteTables[].{Associations:Associations[].{Subnet:SubnetId,Main:Main},Routes:Routes}'
aws ec2 describe-network-acls --filters "Name=vpc-id,Values=$approved_vpc" \
  --query 'NetworkAcls[].{Associations:Associations[].SubnetId,Rules:Entries}'

# From the already approved private probe host with matching routing and SG access.
# Use the owner-managed authentication procedure. Enter passwords only at the prompt.
PGSSLMODE=verify-full PGSSLROOTCERT="$approved_public_ca" PGCONNECT_TIMEOUT=5 \
  psql -X -W --host "$approved_rds_hostname" --port "$approved_rds_port" \
  --username "$approved_handler_db_user" --dbname "$approved_db_name" \
  --set ON_ERROR_STOP=1 -c 'BEGIN READ ONLY;
    SELECT ssl, version FROM pg_stat_ssl WHERE pid = pg_backend_pid();
    SELECT has_column_privilege(current_user, $$public.users$$, $$cognito_sub$$, $$SELECT$$) AS roster_read,
           has_column_privilege(current_user, $$public.notification_outbox$$, $$delivered_at$$, $$UPDATE$$) AS receipt_update,
           has_column_privilege(current_user, $$public.notifications$$, $$deduplication_key$$, $$INSERT$$) AS inbox_insert;
    ROLLBACK;'
```

Expect private PostgreSQL, approved VPC paths, TCP access only as approved, Cognito HTTPS egress through existing paths, and `ssl=t` with TLS 1.2 or later. Expect all three sampled privileges true after 0011 and grant setup. Before 0011 the receipt column is absent. The read-only SQL verifies the probe host and handler login. Actual Lambda network execution and transaction permissions require a staged function and owner-approved synthetic acceptance. Keep the feature disabled if those checks are pending.
