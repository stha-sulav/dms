# DMS host release completion report

The trusted deployment artifacts are packaged and locally verified. The reviewed application ZIP was retained. Live installation is **NO-GO** pending the native AL2023 gate and owner authorization. Public access is **NO-GO** pending the AWS, systemd, protected proxy, lifecycle, replacement and HTTPS gates. The current application was not restored during this local task.

## Architecture and security review

- The owner supplies the host payload through a pinned SSM document or verified Session Manager transfer. The installer verifies the independent digest and safely extracts an exact allowlist. It compares actual file bytes, ownership protections and modes. Expected missing files and safe drift can be repaired. Unsafe destination links and ownership fail closed and require inspection.
- The static installation can complete before Beanstalk creates web.service. A protected manifest inventories both drop-ins, the broker, proxy, SDK and TLS files, and the support units. The static receipt gates startup. Every web startup then checks the effective unit, protected Nginx, credentials and actual kernel filtering. Systemd orders the refresh service and Nginx before web. It retries failed starts after 30 seconds, subject to systemd and EB lifecycle behavior.
- A matching repeated install rechecks effective state and can reactivate valid static files without removing HTTPS approval. Repairs close the startup gate and stop services before replacement. An interrupted or failed activation gets no authorization to serve through Node. Runtime credentials live under /run and use the instance's IMDSv2 role and the existing scoped STS session policy. No temporary role cache is baked into an image.
- The persistent drop-ins live under /usr/lib/systemd/system. Nginx is configured under /etc/dms-aws-isolation/proxy and its PID file under /run/dms-nginx. The managed start and reload use this configuration. HTTPS recovery uses the verified systemd reload and remains separately owner-gated. Standard Nginx access and error log paths remain in use.
- Root platform invocation of Nginx can bypass the systemd managed commands. EB registration, ordering, rollback, boot, log reopen and health reporting must be qualified with live execution evidence. A transient stock listener is enough to fail the public gate. Application identity isolation does not independently restrict other host principals or an unrelated local proxy.
- Preferred replacement provisioning uses a clean AMI derived from the exact EB AL2023 platform build. The fallback is a version-pinned SSM State Manager association on the one proven environment tag. If association creation is unavailable, the document can run against a verified instance ID, or the owner can use Session Manager. The stock-image fallback arrives after SSM registration and needs durable ingress containment to guarantee safety during that interval. AMI, association, tool and platform permissions are unverified in Learner Lab.

## Files changed

| File | Change |
| --- | --- |
| [eb-host-bootstrap.py](../../scripts/deployment/eb-host-bootstrap.py) | Static and registered-host installation, strict archive validation, manifest, repair and activation |
| [90-dms-aws-isolation.conf](../../.platform/aws-isolation/90-dms-aws-isolation.conf) | Web startup ordering, root verification and retry |
| [broker.py](../../.platform/aws-isolation/broker.py) | Static inventory checks and runtime activation verification |
| [HTTPS runner](../../.platform/https/run) | Validates installed prerequisites without implicit package installation |
| [test-eb-host-bootstrap.py](../../scripts/deployment/test-eb-host-bootstrap.py) | First boot, registration, retry, drift, archive links and trailing data |
| [test-eb-aws-isolation.py](../../scripts/deployment/test-eb-aws-isolation.py) | Updated startup and validated reload expectations |
| [package-eb-host.py](../../scripts/deployment/package-eb-host.py) | New independent packaging and ZIP verification command |
| [prepare-eb-ami.sh](../../scripts/deployment/prepare-eb-ami.sh) | New clean-builder staging wrapper |
| [Release runbook](eb-host-release-runbook.md) | New ordered local and owner AWS, Windows and EC2 procedures |
| [Elastic Beanstalk guide](aws-elastic-beanstalk.md), [credential isolation](aws-credential-isolation.md), [HTTPS recovery](https-recovery.md) | Updated owner procedures and links |
| [Completion report](eb-host-completion-report.md) | This verification and handoff record |

Generated release files are listed below. The workspace also contains separate disposable verification outputs in .dms-host-build-check, .dms-host-typecheck and artifacts/aws/dms-host-check. Use the release directory for handoff.

## Verification

| Suite | Passed | Failed | Skipped |
| --- | ---: | ---: | ---: |
| Repository Node suites with session fixture | 898 | 0 | 0 |
| Dedicated report API client fixture | 18 | 0 | 0 |
| Task 2 API, photo resize, report and notification mocks, also covered by the repository suite | 46 | 0 | 0 |
| Host bootstrap | 16 | 0 | 3 |
| AWS credential isolation | 22 | 0 | 20 |
| HTTPS recovery | 20 | 0 | 0 |
| AWS SDK credential process | 3 | 0 | 0 |

- Type checking passed via the npm script in a staging copy containing no environment files. The default Turbopack build compiled, type-checked and generated 51 pages using loopback font fixtures and a synthetic database URL. A separate Webpack attempt found four generated page-type errors in the existing login, exercise, glucose and meal pages. The supported Turbopack build passed with the complete staged inputs.
- Repo-wide Biome returned 150 errors, 14 warnings and 8 informational diagnostics in existing files. There were no TypeScript or JavaScript source edits. Changed Python and shell syntax checks passed. Verified manifest hashes, deterministic archive bytes, SSM embedded file bytes and shell syntax, ZIP CRC and path checks, and the exact protected Procfile. Older host archive rejection passed because those archives lack the protected Nginx base files.
- Three bootstrap cases require POSIX Bash or root-owned Linux permissions. They cover launcher denial, missing launcher execution, and writable bootstrap directories.
- Twenty isolation cases require Linux. Eight cover the root-owned cache, atomic permissions, refresh locking, invalid and fresh caches, interrupted runtime initialization, web group write denial and unsafe paths. Twelve use the AL2023 package fixture for privileged installation, idempotency, reactivation, interruption, app/config hook fixtures, unsafe metadata and systemd unit parsing. WSL returned access denied, and Docker was unavailable from the session. The native Nginx and Linux build artifact probes were therefore unexecuted, including native proxy syntax, PID/reload, HTTP 503/health and authenticated-dashboard checks. The linked runbook provides the offline gate.
- AWS configuration, actual subnet ACLs, deployed version, restricted STS enforcement, IPv6 routing and cgroup BPF, real EB deregistration and registration, native log rotation, HTTPS recovery from the existing backup, reboot and replacement were unverified. Mocked results provide no live AWS evidence. No live resources, instance, deployment, database, Task 2 flags, event mappings or TLS permissions were changed.

## Final artifacts

All paths are relative to the repository root. Verify SHA256SUMS against its separately approved digest before verifying the four release files.

| Path | Bytes | SHA-256 | Purpose and compatibility |
| --- | ---: | --- | --- |
| artifacts/aws/dms-host-release/dms-host-bootstrap.tar.gz | 21,464 | 8676c7cc0b641788505ee916158e42d636c94577f437108c716ddaa96597c496 | Trusted static host inputs. Exactly 23 regular allowlisted files. No symbolic or hard links. Requires the paired bootstrap and AL2023 platform qualification. |
| artifacts/aws/dms-host-release/eb-host-bootstrap.py | 13,422 | fca777d536f4f523bd0949ecce6576d277636b76d49f4df4e5b62aee528747c6 | Trusted installer. Verified Python syntax and archive behavior. Requires system Python, root and systemd on the target. |
| artifacts/aws/dms-host-release/dms-host-provision.ssm.json | 49,090 | 9bf7c64554ade776dadf65d35ef1f88877ca6d4f5e7a068cf2f03bafaf4629a1 | First-boot and repeat provisioning. Verified embedded digests and shell syntax. Requires SSM Command documents, SSM Agent and qualified targeting. |
| artifacts/aws/dms-host-release/prepare-eb-ami.sh | 994 | 378f14a5a47ad7ef85db051518be232de53180f501c6b46b2d3eecbfb552fe22 | Static-only AMI staging. Verified shell syntax. Requires clean matching AL2023 EB builder and owner AMI permission. |
| artifacts/aws/dms-host-release/SHA256SUMS | 357 | 7c1234dab1d3e1945c04b3ffd8fc18571aaf41d143020a9044128332ce521d34 | Independent transfer inventory. All four entries verified. |
| artifacts/aws/dms-release-89h7md/dms-app.zip | 15,581,244 | 58ff3acd4329dfbd1f5430e015dc513035d395fb7d8a1843322be4c5d262e5dc | Retained candidate, Linux x64 and Node 26.14.0 native artifact gate. ZIP CRC, launcher and scoped content checks passed. Its only links are two internal Next.js dependency links to pg and Sharp. Verify the deployed version separately. |

The host payload, bootstrap, SSM document and AMI wrapper can be regenerated with the following PowerShell command for a fresh release directory:

~~~powershell
python -B scripts/deployment/package-eb-host.py artifacts/aws/dms-host-next --app artifacts/aws/dms-release-89h7md/dms-app.zip
~~~

## Live handoff and rollback

Follow the [ordered deployment and qualification runbook](eb-host-release-runbook.md). It includes both ACL holds, release identity, transfer verification, installation, effective settings and runtime probes, app/config updates, reboot, replacement, owner HTTPS recovery, public restoration and ACL cleanup.

Keep or restore both subnet holds after a failure. Quiesce web, protected Nginx and HTTPS renewal. Investigate sanitized status and repair using independently verified host inputs. Retain keys and backup evidence. Roll back only to an eligible launcher-only application version and repeat affected gates. An ineligible EB rollback or lack of proven proxy isolation blocks public access.
