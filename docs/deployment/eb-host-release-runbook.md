# DMS host release and Elastic Beanstalk qualification

All live steps are for the owner in AWS Academy Learner Lab. Keep both temporary subnet ACL holds in place until public restoration is approved. Use a controlled source allowed by the holds for external probes. Stop on a command failure, unexpected result or missing evidence.

## Local Linux gate before installation

Run from repo-root Windows PowerShell using a preloaded AL2023 verification image pinned by digest. It needs nginx, systemd tools, Python, OpenSSL, unzip, Node 26.14.0 x64, util-linux and a non-root UID 1000 account. Use a clean tooling image without installed DMS files. The gate uses a disconnected container network and verifies the final bytes without rebuilding the app.

~~~powershell
$image = '<preloaded AL2023 verification image digest>'
$repo = (Get-Location).Path
$linuxGate = @'
set -euo pipefail
mkdir -p /host /release /legacy-fixture/.platform
chmod 0700 /host
cp -R /platform-source/. /legacy-fixture/.platform/
find /legacy-fixture/.platform -type f -exec sed -i 's/\r$//' {} +
cp /tests/test-eb-*.py /tests/verify-eb-https.mjs /tmp/
cp /artifact/eb-host-bootstrap.py /tmp/
(cd /artifact && sha256sum --check --strict SHA256SUMS)
(cd /app-zip && sha256sum --check --strict dms-app.zip.sha256)
unzip -tq /app-zip/dms-app.zip
unzip -oq /app-zip/dms-app.zip -d /release
python3 -I -B - <<'PY'
from pathlib import Path
from runpy import run_path
bootstrap = run_path('/tmp/eb-host-bootstrap.py')
root = Path('/artifact')
checksum = next(line.split()[0] for line in (root/'SHA256SUMS').read_text().splitlines()
                if line.endswith('  dms-host-bootstrap.tar.gz'))
bootstrap['unpack'](bootstrap['verify_payload'](root/'dms-host-bootstrap.tar.gz', checksum), Path('/host'))
PY
cd /host
python3 -B /tmp/test-eb-host-bootstrap.py -v
python3 -B /tmp/test-eb-aws-isolation.py -v
python3 -B /tmp/test-eb-https-recovery.py -v
node /tmp/verify-eb-https.mjs
chown -hR 1000:1000 /release
cd /release
app_user=$(getent passwd 1000 | cut -d: -f1)
test -n "$app_user"
runuser -u "$app_user" -- node /tests/verify-aws-app.mjs
runuser -u "$app_user" -- node /tests/verify-authenticated-dashboards.mjs
'@
$mounts = @(
  '--mount', "type=bind,source=$repo/artifacts/aws/dms-host-release,target=/artifact,readonly",
  '--mount', "type=bind,source=$repo/artifacts/aws/dms-release-89h7md,target=/app-zip,readonly",
  '--mount', "type=bind,source=$repo/scripts/deployment,target=/tests,readonly",
  '--mount', "type=bind,source=$repo/.platform,target=/platform-source,readonly"
)
docker run --rm --pull=never --network none --platform linux/amd64 --user 0 --entrypoint /bin/bash @mounts $image -c $linuxGate
~~~

This gate exercises native Nginx, filesystem checks and the systemd parser. Production systemd, BPF attachment and actual EB lifecycle behavior require the live qualification below.

## 1. Read-only verification in AWS CloudShell

Set these variables from the approved deployment record before running the block. Use the exact current platform ARN, reviewed version label, EC2 instance, both held subnets, their temporary and original ACLs, and the deployed report function and mapping IDs.

~~~bash
set -euo pipefail
export AWS_REGION=us-east-1 AWS_DEFAULT_REGION=us-east-1 AWS_PAGER=
: "${DMS_ENV:?}" "${DMS_VERSION:?}" "${DMS_PLATFORM:?}" "${DMS_INSTANCE:?}"
: "${SUBNET_1:?}" "${SUBNET_2:?}" "${HOLD_1:?}" "${HOLD_2:?}" "${ORIGINAL_1:?}" "${ORIGINAL_2:?}"
: "${REPORT_FN:?}" "${EXPORT_MAPPING:?}" "${FAILURE_MAPPING:?}"
test "$SUBNET_1" != "$SUBNET_2"
test "$HOLD_1" != "$HOLD_2"
aws sts get-caller-identity --query '[Account,Arn]' --output text
read -r app version platform status < <(
  aws elasticbeanstalk describe-environments --environment-names "$DMS_ENV" +    --query 'Environments[0].[ApplicationName,VersionLabel,PlatformArn,Status]' --output text
)
test "$version" = "$DMS_VERSION"
test "$platform" = "$DMS_PLATFORM"
test "$status" = Ready
aws elasticbeanstalk describe-environment-resources --environment-name "$DMS_ENV" +  --query 'EnvironmentResources.{Instances:Instances[*].Id,Groups:AutoScalingGroups[*].Name}'
aws ec2 describe-instances --instance-ids "$DMS_INSTANCE" +  --query 'Reservations[].Instances[].{Id:InstanceId,Image:ImageId,Profile:IamInstanceProfile.Arn,Metadata:MetadataOptions,Subnet:SubnetId,Groups:SecurityGroups[].GroupId}'
aws ec2 describe-addresses --public-ips 32.194.100.19 --query 'Addresses[0].[InstanceId,AssociationId,AllocationId]'
aws ssm describe-instance-information --filters "Key=InstanceIds,Values=$DMS_INSTANCE" +  --query 'InstanceInformationList[].[InstanceId,PingStatus,PlatformName]'
aws elasticbeanstalk describe-configuration-settings --application-name "$app" --environment-name "$DMS_ENV" +  --query "ConfigurationSettings[].OptionSettings[?OptionName=='TASK2_API_ENABLED' || OptionName=='TASK2_REPORT_READS_ENABLED' || OptionName=='TASK2_PHOTO_STATE_ENABLED' || OptionName=='TASK2_ASYNC_PHOTOS_ENABLED'].[OptionName,Value]" --output text
test "$(aws lambda get-function-configuration --function-name "$REPORT_FN" +  --query Environment.Variables.LIVE --output text)" = false
for mapping in "$EXPORT_MAPPING" "$FAILURE_MAPPING"; do
  test "$(aws lambda get-event-source-mapping --uuid "$mapping" --query State --output text)" = Disabled
done
~~~

Require exact membership and EIP attachment, SSM online, IMDSv2 required, the approved instance profile, and all Task 2 flags disabled or absent with their defaults verified. Inspect the reported security groups with **aws ec2 describe-security-groups --group-ids** and the recorded IDs. Direct port 8080 must remain private. Preserve schema baseline 0009. Repeat only checks affected by each subsequent lifecycle operation.

## 2. Verify both temporary subnet ACL protections

In the same CloudShell session:

~~~bash
for n in 1 2; do
  s="SUBNET_$n"; h="HOLD_$n"; o="ORIGINAL_$n"
  test "${!h}" != "${!o}"
  test "$(aws ec2 describe-network-acls --filters "Name=association.subnet-id,Values=${!s}" +    --query 'NetworkAcls[0].NetworkAclId' --output text)" = "${!h}"
  aws ec2 describe-network-acls --network-acl-ids "${!h}" "${!o}" +    --query 'NetworkAcls[].{Id:NetworkAclId,Vpc:VpcId,Default:IsDefault,Associations:Associations,Rules:Entries}'
done
~~~

Compare ordered ingress and egress rules, including IPv6 and return traffic, with the owner record. Verify both subnet associations, SSM reachability, denial from outside the allowed test CIDRs, and coverage of every replacement subnet and entry point.

## 3. Verify the currently deployed release

In CloudShell:

~~~bash
read -r bucket key < <(
  aws elasticbeanstalk describe-application-versions --application-name "$app" +    --version-labels "$DMS_VERSION" --query 'ApplicationVersions[0].SourceBundle.[S3Bucket,S3Key]' --output text
)
hash=$(aws s3 cp "s3://$bucket/$key" - --only-show-errors | sha256sum)
test "${hash%% *}" = 58ff3acd4329dfbd1f5430e015dc513035d395fb7d8a1843322be4c5d262e5dc
aws elasticbeanstalk describe-instances-health --environment-name "$DMS_ENV" --attribute-names Deployment +  --query 'InstanceHealthList[].[InstanceId,Deployment.VersionLabel,Deployment.DeploymentId,Deployment.Status]'
~~~

If enhanced instance health is unavailable, corroborate version and deployment ID using EB events and the target's deployment metadata. The registered S3 object digest alone cannot prove what ran on an instance. Stop if provenance or rollback eligibility is ambiguous.

## 4. Verify and transfer from Windows PowerShell

Use the independently approved digest of SHA256SUMS from the completion record.

~~~powershell
$release = (Resolve-Path 'artifacts/aws/dms-host-release').Path
$expectedManifest = '<owner-approved SHA256SUMS digest>'
if ((Get-FileHash "$release/SHA256SUMS").Hash.ToLowerInvariant() -ne $expectedManifest) { throw 'Manifest mismatch' }
Get-Content "$release/SHA256SUMS" | ForEach-Object {
  $expected, $name = $_ -split '  ', 2
  if ($name -notmatch '^(dms-host-bootstrap\.tar\.gz|eb-host-bootstrap\.py|dms-host-provision\.ssm\.json|prepare-eb-ami\.sh)$') { throw 'Unexpected path' }
  if ((Get-FileHash (Join-Path $release $name)).Hash.ToLowerInvariant() -ne $expected) { throw "Digest mismatch for $name" }
}
Get-FileHash 'artifacts/aws/dms-release-89h7md/dms-app.zip'
~~~

Upload the reviewed SSM JSON through the owner CloudShell file upload control. That document embeds the archive and bootstrap and verifies both independently on EC2 before installation. In CloudShell, after authorization to publish the document, use a release-specific name and its numeric version:

~~~bash
: "${DMS_DOC_SHA:?}" "${DMS_DOC:?}"
printf '%s  dms-host-provision.ssm.json\n' "$DMS_DOC_SHA" | sha256sum --check --strict
doc_ver=$(aws ssm create-document --name "$DMS_DOC" --document-type Command --document-format JSON +  --content file://dms-host-provision.ssm.json --query DocumentDescription.DocumentVersion --output text)
aws ssm describe-document --name "$DMS_DOC" --document-version "$doc_ver" +  --query 'Document.[Name,DocumentVersion,Status]'
~~~

If document publication is denied, use an existing approved private transfer channel and a newly created root-owned 0700 directory on the target, such as /root/dms-release. Verify both independently recorded digests there before any script execution.

## 5. Verify EC2 prerequisites and quiesce

Use EC2 Session Manager on the exact member instance. Review cloud-init, EB events and unit commands before making changes. Filter evidence to expected settings. Keep service environments, AWS output containing credentials, and TLS private files out of the evidence.

~~~bash
sudo systemctl show cloud-final.service -p ActiveState -p Result -p ExecMainStatus
sudo systemd-analyze unit-paths
sudo systemctl show web.service nginx.service -p LoadState -p ActiveState -p FragmentPath +  -p DropInPaths -p NeedDaemonReload -p ExecStartPre -p ExecStart -p ExecReload -p ExecStop
sudo rpm -q nginx systemd awscli-2 ca-certificates openssl
sudo stat -fc '%T' /sys/fs/cgroup
sudo ss -lntp
~~~

Require completed bootstrap, the reviewed AL2023 platform, cgroup2 and no concurrent EB changes. Stop the owner-identified legacy TLS job if present. With live authorization, run **sudo systemctl stop web.service nginx.service**. Confirm no separate Node or Nginx master still listens.

## 6. Install and verify protected Nginx

In CloudShell, after live installation approval:

~~~bash
cmd=$(aws ssm send-command --document-name "$DMS_DOC" --document-version "$doc_ver" +  --instance-ids "$DMS_INSTANCE" --parameters Mode=Install --query Command.CommandId --output text)
aws ssm wait command-executed --command-id "$cmd" --instance-id "$DMS_INSTANCE"
aws ssm get-command-invocation --command-id "$cmd" --instance-id "$DMS_INSTANCE" +  --query '[Status,ResponseCode]' --output text
~~~

Manual equivalent in an EC2 Session Manager root shell. Set the two digest variables in that shell from the approved record.

~~~bash
set -euo pipefail
cd /root/dms-release
printf '%s  %s\n' "$DMS_BOOTSTRAP_SHA" eb-host-bootstrap.py "$DMS_ARCHIVE_SHA" dms-host-bootstrap.tar.gz +  | sha256sum --check --strict
/usr/bin/python3 -I -B ./eb-host-bootstrap.py ./dms-host-bootstrap.tar.gz "$DMS_ARCHIVE_SHA"
~~~

Back in EC2 Session Manager, use these same host checks after each lifecycle event. The broker validates the trusted manifest, exact drop-ins, effective systemd protection, active protected Nginx master and a usable restricted session.

~~~bash
sudo /usr/bin/python3 -I -B /etc/dms-aws-isolation/broker.py verify-host
sudo systemctl show web.service -p ActiveState -p User -p Group -p NoNewPrivileges +  -p CapabilityBoundingSet -p Delegate -p IPAddressAllow -p IPAddressDeny -p DropInPaths
sudo systemctl show nginx.service -p ActiveState -p MainPID -p PIDFile -p DropInPaths -p ExecReload
sudo systemctl reload nginx.service
sudo /usr/bin/python3 -I -B /etc/dms-aws-isolation/broker.py verify-host
test "$(curl -sS -o /dev/null -w '%{http_code}' http://127.0.0.1/)" = 503
~~~

## 7. Start and verify the existing application

On EC2:

~~~bash
sudo systemctl start web.service
systemctl is-active web.service nginx.service
web_pid=$(systemctl show web.service -p MainPID --value)
test "$web_pid" -gt 1
sudo cat "/proc/$web_pid/cgroup"
sudo awk '/^(Uid|Gid|CapEff|CapBnd|NoNewPrivs):/' "/proc/$web_pid/status"
sudo ss -lntp '( sport = :80 or sport = :443 or sport = :8080 )'
for url in http://127.0.0.1:8080/api/health http://127.0.0.1/api/health; do
  test "$(curl -fsS --max-time 5 -o /dev/null -w '%{http_code}' "$url")" = 200
done
test "$(curl -fsSI --max-time 5 -o /dev/null -w '%{http_code}' http://127.0.0.1/api/health)" = 200
test "$(curl -sS -X POST --max-time 5 -o /dev/null -w '%{http_code}' http://127.0.0.1/api/health)" = 405
test "$(curl -sS --max-time 5 -o /dev/null -w '%{http_code}' http://127.0.0.1/login)" = 503
sudo journalctl -b -u web.service -u dms-aws-credential-refresh.service -u nginx.service -p warning --no-pager
~~~

Require webapp, zero capability sets, NoNewPrivs 1 and loopback port 8080. During web startup the broker checks ingress and egress BPF attachments and probes both IMDS addresses from the actual service. Verify IPv6 routing using **ip -6 route get fd00:ec2::254**. If IPv6 has no route, retain the proof gap for routed IPv6 until qualified on an authorized host. Verify isolation of TLS paths and privileged sockets from the web process's mount namespace and review same-UID processes and local forwarding services.

Perform approved synthetic Cognito and RDS probes. Check the denial of the existing HTTPS backup from the restricted AWS profile, without printing the secret value or raw CLI error. In EC2 Session Manager:

~~~bash
: "${DMS_HTTPS_SECRET_ARN:?}"
if result=$(sudo -u webapp env -i PATH=/usr/sbin:/usr/bin AWS_EC2_METADATA_DISABLED=true +  AWS_PROFILE=dms-web AWS_CONFIG_FILE=/etc/dms-aws-isolation/sdk-config +  AWS_SHARED_CREDENTIALS_FILE=/dev/null AWS_PAGER= +  aws --region us-east-1 secretsmanager get-secret-value --secret-id "$DMS_HTTPS_SECRET_ARN" 2>&1 >/dev/null); then
  unset result
  exit 1
fi
case "$result" in *AccessDenied*) ;; *) unset result; exit 1 ;; esac
unset result
~~~

Observe the normal session rotation window and check **sudo stat /run/dms-aws-credentials/session.json** before and after. Require cache replacement with the same running web PID. Inspect metadata only. For a due refresh, use **sudo systemctl start dms-aws-credential-refresh.service**.

## 8. Qualify application deployment and configuration changes

With both holds still applied and on an approved qualification host, collect Nginx execution telemetry across each operation. If the authorized audit tooling is available, use these commands in EC2 Session Manager:

~~~bash
sudo auditctl -w /usr/sbin/nginx -p x -k dms_proxy_qual
sudo auditctl -a always,exit -F arch=b64 -S kill,tgkill,tkill,pidfd_send_signal -k dms_proxy_sig
sudo sha256sum /usr/lib/systemd/system/web.service.d/90-dms-aws-isolation.conf +  /usr/lib/systemd/system/nginx.service.d/90-dms-proxy.conf
~~~

In CloudShell, after explicit deployment approval, use a new reviewed version label referencing the same approved ZIP. After the first update, verify both hold associations if placement changed, application membership, runtime and pre-TLS probes. Then run the configuration-only test using an owner-reviewed options JSON file.

~~~bash
: "${DMS_QUAL_VERSION:?}" "${DMS_QUAL_OPTIONS_JSON:?}"
aws elasticbeanstalk update-environment --environment-name "$DMS_ENV" --version-label "$DMS_QUAL_VERSION"
aws elasticbeanstalk wait environment-updated --environment-names "$DMS_ENV"
~~~

~~~bash
aws elasticbeanstalk update-environment --environment-name "$DMS_ENV" +  --option-settings "file://$DMS_QUAL_OPTIONS_JSON"
aws elasticbeanstalk wait environment-updated --environment-names "$DMS_ENV"
aws elasticbeanstalk describe-events --environment-name "$DMS_ENV" --max-items 20 +  --query 'Events[].{Date:EventDate,Severity:Severity,Message:Message}'
~~~

On EC2, use **sudo ausearch -k dms_proxy_qual -i**, **sudo ausearch -k dms_proxy_sig -i**, the matching EB engine log timestamps and **sudo ss -lntp**. Correlate signals to the tracked master from the service PID file. Recheck the drop-in hashes and repeat the runtime checks. Review only Nginx-related events and redact unexpected data. Remove the exact qualification rules after testing. Use equivalent authorized telemetry if the platform does not support the audit rules.

~~~bash
sudo auditctl -W /usr/sbin/nginx -p x -k dms_proxy_qual
sudo auditctl -d always,exit -F arch=b64 -S kill,tgkill,tkill,pidfd_send_signal -k dms_proxy_sig
~~~

Distinguish validation-only invocations from process starts or signals. Only the protected master may listen. A stock master, direct EB-managed reload, unknown listener, lost drop-in, unobserved transition or rollback to an ineligible version is a stop. These checks are mandatory for application and configuration deployments, restart, reboot and fresh launch. A quiet listener snapshot can miss a transient master.

Check EB health, EB log collection and configured CloudWatch ingestion. On EC2, run **sudo logrotate --debug /etc/logrotate.conf** and inspect the Nginx recipe. During an approved rotation require it to reopen logs for the protected master in /run/dms-nginx/nginx.pid. Check **sudo ls -l /proc/"$(systemctl show nginx.service -p MainPID --value)"/fd** before and after, and verify a subsequent health request lands in the active access log. Any stock PID assumption or missing health telemetry requires remediation and requalification.

## 9. Reboot qualification

On the approved EC2 instance record **cat /proc/sys/kernel/random/boot_id**, then after explicit approval run **sudo systemctl reboot** in Session Manager. Reconnect, require a new boot ID, and repeat the pre-TLS, runtime, drop-in and effective unit checks. Review boot-time Nginx exec telemetry and verify the cache dates from the new boot. Capture a failed automatic start before retrying. If TLS was already owner-approved, verify recovery and the HTTPS response matrix separately.

## 10. Prepare automatic replacement

**Preferred, matching custom AMI.** Use a clean dedicated copy of the exact EB platform AMI, matching architecture and platform release, before application configuration. Obtain explicit approval for the builder, snapshot, AMI and EB update. Keep application secrets, HTTPS keys, approvals, and AWS credentials out of the build. Transfer the verified host release to a protected builder directory. In Session Manager, from its root shell:

~~~bash
cd /root/dms-release
sha256sum --check --strict SHA256SUMS
bash ./prepare-eb-ami.sh "$DMS_ARCHIVE_SHA"
~~~

The script stages static files before web.service exists and never activates the broker or HTTPS. Review image file inventory and build provenance, and follow owner-approved image sealing for cloud-init and SSM identity. In CloudShell after authorization:

~~~bash
: "${DMS_BUILDER:?}" "${DMS_AMI_NAME:?}"
aws ec2 stop-instances --instance-ids "$DMS_BUILDER"
aws ec2 wait instance-stopped --instance-ids "$DMS_BUILDER"
ami=$(aws ec2 create-image --instance-id "$DMS_BUILDER" --name "$DMS_AMI_NAME" --query ImageId --output text)
aws ec2 wait image-available --image-ids "$ami"
aws ec2 describe-images --image-ids "$ami" --query 'Images[0].[ImageId,OwnerId,State,Architecture]'
aws elasticbeanstalk update-environment --environment-name "$DMS_ENV" +  --option-settings "Namespace=aws:autoscaling:launchconfiguration,OptionName=ImageId,Value=$ami"
aws elasticbeanstalk wait environment-updated --environment-names "$DMS_ENV"
~~~

The web unit starts protected Nginx and obtains fresh scoped credentials using IMDSv2 and STS when EB registers and starts it. The app starts after validation. Rebuild from the matching base and requalify on EB platform changes. [AWS custom AMI requirements](https://docs.aws.amazon.com/elasticbeanstalk/latest/dg/using-features.customenv.html)

**Fallback, SSM State Manager.** If Learner Lab denies custom AMIs, target the pinned document at a proven environment-specific tag propagated to replacements. Use only an owner-approved existing tag. The following commands run in CloudShell, with separate live approval for the association:

~~~bash
: "${DMS_TAG_KEY:?}" "${DMS_TAG_VALUE:?}"
aws ec2 describe-instances --filters "Name=tag:$DMS_TAG_KEY,Values=$DMS_TAG_VALUE" +  'Name=instance-state-name,Values=pending,running,stopping,stopped' +  --query 'Reservations[].Instances[].[InstanceId,State.Name,VpcId,SubnetId]' --output table
~~~

Confirm every matched instance and eligible app version before enabling Activate mode. Then:

~~~bash
association=$(aws ssm create-association --name "$DMS_DOC" --document-version "$doc_ver" +  --association-name dms-host-provision --targets "Key=tag:$DMS_TAG_KEY,Values=$DMS_TAG_VALUE" +  --parameters Mode=Activate --schedule-expression 'rate(30 minutes)' --max-concurrency 1 --max-errors 0 +  --query AssociationDescription.AssociationId --output text)
aws ssm describe-association --association-id "$association" +  --query 'AssociationDescription.{Id:AssociationId,Targets:Targets,Version:DocumentVersion,Status:Overview.Status}'
~~~

SSM arrives asynchronously. Stock Nginx may listen before the trusted files arrive, and EB may replace or roll back a host before SSM completes. Keep durable ingress protection covering all replacements. If the timing fails, qualify this path for supervised recovery only. If the association is denied, use the pinned Run Command per verified instance or the manual Session Manager path. Keep IAM and EB-managed user data intact. [State Manager target behavior](https://docs.aws.amazon.com/systems-manager/latest/userguide/systems-manager-state-manager-targets-and-rate-controls.html)

## 11. Qualify replacement under both holds

Observe the authorized AMI-driven change or owner-authorized replacement. Rerun relevant membership, EIP, ACL and SSM checks for the new instance before attempting any repair. For State Manager, record **aws ssm describe-association-executions --association-id "$association"** and verify execution against the new instance and pinned version. Capture the stock-to-protected timing and review EB events for rollback. Require automatic host readiness, a fresh cache, approved app and protected Nginx, runtime security and the pre-TLS response matrix. Require no TLS approval or private key on the replacement before the owner recovery step.

## 12. HTTPS recovery and final security verification

After the owner authorizes recovery for this specific host and confirms the backup and EIP, in EC2 Session Manager:

~~~bash
sudo install -o root -g root -m 0600 /dev/null /etc/dms-eb-https/private/recovery-approved
sudo systemctl start dms-https-renew.service
sudo systemctl show dms-https-renew.service -p Result -p ExecMainStatus
sudo /usr/bin/python3 -I -B /etc/dms-aws-isolation/broker.py verify-host
sudo openssl x509 -in /run/dms-eb-https/active/fullchain.pem -noout -fingerprint -sha256 -dates -ext subjectAltName
sudo curl --cacert /run/dms-eb-https/active/fullchain.pem --resolve 32.194.100.19:443:127.0.0.1 +  -fsS https://32.194.100.19/api/health
test "$(curl -sS -o /dev/null -w '%{http_code} %{redirect_url}' http://127.0.0.1/login)" +  = '308 https://32.194.100.19/login'
~~~

Verify the existing backup restored, the timer is active, HTTPS health works and client sign-in succeeds with the independently verified public certificate. Observe a renewal check and protected reload. Missing, expired or incompatible material needs a separate owner decision. Check Task 2 flags, report LIVE=false and both event mappings again if affected. [HTTPS recovery procedure](https-recovery.md)

## 13. Restore public access, then retire the temporary ACLs

Require every live gate above, including unattended replacement safety. If SSM permits a transient stock listener and durable ingress containment is unavailable, public access remains NO-GO. Restoring public access and removing the temporary ACL resources require separate owner authorization. With the reviewed original rules and both current temporary associations confirmed, run in CloudShell:

~~~bash
for n in 1 2; do
  s="SUBNET_$n"; h="HOLD_$n"; o="ORIGINAL_$n"
  assoc=$(aws ec2 describe-network-acls --network-acl-ids "${!h}" +    --query "NetworkAcls[0].Associations[?SubnetId=='${!s}'].NetworkAclAssociationId | [0]" --output text)
  test "$assoc" != None
  aws ec2 replace-network-acl-association --association-id "$assoc" --network-acl-id "${!o}"
done
~~~

From the expected public test source in Windows PowerShell:

~~~powershell
curl.exe --cacert .\dms-public-cert.pem -fsS https://32.194.100.19/api/health
curl.exe -fsSI http://32.194.100.19/api/health
curl.exe -sS -o NUL -w '%{http_code} %{redirect_url}' http://32.194.100.19/login
~~~

Confirm health, fixed HTTPS redirect, expected certificate and access scope. Keep both ACL resources until restoration evidence is approved and rollback no longer depends on them. In CloudShell verify both ACLs are unused and non-default before deleting:

~~~bash
for acl in "$HOLD_1" "$HOLD_2"; do
  test "$(aws ec2 describe-network-acls --network-acl-ids "$acl" +    --query 'NetworkAcls[0].IsDefault' --output text | tr '[:upper:]' '[:lower:]')" = false
  test "$(aws ec2 describe-network-acls --network-acl-ids "$acl" +    --query 'length(NetworkAcls[0].Associations)' --output text)" = 0
done
for acl in "$HOLD_1" "$HOLD_2"; do
  aws ec2 delete-network-acl --network-acl-id "$acl"
done
~~~

## Fail-closed recovery

Keep or restore both ACL holds. If an ACL association change already occurred, use its current association ID and re-associate the reviewed temporary ACL. If the holds have been retired, use the owner's approved ingress-isolation procedure. Halt concurrent EB operations. If State Manager was configured, the authorized owner can stop future executions in CloudShell with **aws ssm delete-association --association-id "$association"**. Wait for an in-flight SSM action to finish or cancel its exact command through **aws ssm cancel-command --command-id "$cmd" --instance-ids "$DMS_INSTANCE"** when applicable. In EC2 Session Manager:

~~~bash
sudo systemctl stop web.service nginx.service dms-https-renew.timer dms-https-renew.service
sudo systemctl show web.service nginx.service -p ActiveState -p Result
sudo ss -lntp
~~~

Investigate sanitized journals, protected path metadata, unit conflicts and remaining listeners. A rejected digest or unsafe destination needs owner investigation. Retry only with a verified trusted release and retain certificate material. Roll back only to an eligible application ZIP with the protected launcher, and reverify every affected control. Leave the environment isolated if it attempts an ineligible rollback or if the platform bypass remains unresolved.
