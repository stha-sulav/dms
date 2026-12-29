# CloudShell protected release build

Upload `dms-cloudshell-release-build-notification-corrected.tar.gz` through **Actions > Upload file**
in the standard AWS CloudShell console. Upload the archive to your home directory
and verify it against the independently supplied SHA-256 before extraction.
Extract and run it from `/tmp`, where it has space for temporary build files.
Use an x86-64 session with the local Docker daemon and default Buildx builder.

```bash
bundle=dms-cloudshell-release-build-notification-corrected
cd "$HOME"
sha256sum --strict --check "$bundle.tar.gz.sha256"
work=$(mktemp -d /tmp/dms-corrected-input.XXXXXXXX)
tar -xzf "$bundle.tar.gz" -C "$work"
cd "$work/$bundle"
sha256sum --strict --check INPUT-SHA256SUMS
bash ./build-release.sh
```

The script builds a public tooling image on Amazon Linux 2023 with Node.js
26.15.1, then downloads public fonts, the public RDS CA and integrity-locked npm
dependencies. The public containers receive only the npm manifests and public
downloader. The application is mounted only after networking is disabled.
The application build uses `npm ci --offline`, runs the existing protected tests
and produces the app ZIP and bootstrap archive. The next container extracts the
archives and verifies the exact eight-route policy directly from the host archive
with networking disabled. The app
and dashboard tests run as UID and GID 1000.

CloudShell pulls the digest-pinned Linux/amd64 Lambda image after the Beanstalk
containers exit. Both runtime probes and the notification tests run with networking
disabled. All five notification flags default to disabled. The script uses
public registries and repositories for inputs. It leaves existing Docker data
in place and performs no AWS resource operations.

## Resume a corrected build

Resume only from a private workspace produced from this corrected bundle.
Run `bash build-release.sh --resume /tmp/dms-release-build.XXXXXXXX` with the
actual workspace path. Resume reuses archive bytes and reruns every protected
package check in a fresh offline container. Start a fresh build for any earlier
input revision or if the previous workspace or checksums are unavailable.

## Disk measurements

Use a fresh eligible CloudShell session or have the owner reclaim space from
the previous failed build before running. The script stops before a phase if
less than 1 GiB is free. This reserve is a start-of-phase check. Each run logs
free bytes and inodes on the Docker and work filesystems every second and
prints the peak additional use plus the 1 GiB reserve. If both paths share a
filesystem, use that figure once. The download and build use one npm cache
on disk, and Docker discards each disposable container before starting the
next. Only the small tooling image uses BuildKit.

To size a repeat run, start with an otherwise idle, clean Docker cache and
compare initial free space with the lowest sampled free space from a
successful run. Add at least 1 GiB for operating headroom and brief spikes
between samples. A failed run supplies a lower bound on space consumed during
that attempt. The complete build's minimum is unmeasured until it finishes.

## Download verified artifacts

After a successful run, use **Actions > Download file** with the two printed
absolute paths for `dms-deployment-artifacts.tar.gz` and its
`.sha256` file. Download both before ending the CloudShell session.
Use `sha256sum -c dms-deployment-artifacts.tar.gz.sha256` before extracting.
Then run `sha256sum -c SHA256SUMS` in the extracted `final/` directory.
The archive contains the app ZIP and protected bootstrap, both Lambda ZIPs,
the PostgreSQL layer, the migration ZIP and verification logs.

If the owner uses the pinned SSM document, generate it only after verifying and
downloading the corrected protected app. From the matching reviewed workspace,
point the packager to the downloaded app ZIP and its checksum. Verify the
resulting host manifest and compare the policy with the qualified CloudShell
host archive before using the document.

```powershell
python -B scripts/deployment/package-eb-host.py artifacts/aws/dms-host-notification-corrected --app artifacts/aws/<verified-final-directory>/dms-app.zip
```
