#!/usr/bin/env bash
set -Eeuo pipefail
umask 077

bundle=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd -P)
cd -- "$bundle"
[[ "$(uname -sm)" == 'Linux x86_64' ]] || {
  printf 'Run this build on Linux x86-64.\n' >&2
  exit 1
}
resume=
if (( $# == 2 )) && [[ "$1" == --resume && "$2" =~ ^/tmp/dms-release-build\.[[:alnum:]]{8}$ ]]; then
  resume=$2
  if [[ ! -d "$resume" || -L "$resume" || ! -O "$resume" || "$(stat -c %a -- "$resume")" != 700 ]]; then
    printf 'Expected the original private workspace from this CloudShell user: %s\n' "$resume" >&2
    exit 1
  fi
elif (( $# != 0 )); then
  printf 'Usage: bash build-release.sh [--resume /tmp/dms-release-build.XXXXXXXX]\n' >&2
  exit 1
fi
work=$(mktemp -d /tmp/dms-release-build.XXXXXXXX)
mkdir "$work"/{docker-config,docker-home,tmp,evidence,downloads,built}
export TMPDIR="$work/tmp"
docker_bin=$(command -v docker)
docker_clean() {
  env -i PATH="$PATH" HOME="$work/docker-home" TMPDIR="$TMPDIR" \
    "$docker_bin" --config "$work/docker-config" --host unix:///var/run/docker.sock "$@"
}

[[ "$(docker_clean info --format '{{.OSType}}/{{.Architecture}}')" == 'linux/x86_64' ]]
docker_root=$(docker_clean info --format '{{.DockerRootDir}}')
reserve=$((1024 * 1024 * 1024))
phase=preflight
disk_log="$work/disk-samples.tsv"
disk_values() {
  df -B1 --output=avail,iavail -- "$docker_root" "$work" | awk '
    NR > 1 && $1 ~ /^[0-9]+$/ && $2 ~ /^[0-9]+$/ { values = values " " $1 " " $2; rows++ }
    END { if (rows != 2) exit 1; print substr(values, 2) }'
}
sample_disk() {
  local values
  values=$(disk_values) || return
  printf '%s %s %s\n' "$(date -u +%FT%TZ)" "$1" "$values" >> "$disk_log"
}
report_disk() {
  awk -v reserve="$reserve" '
    NR == 1 { start[1] = low[1] = $3; start[2] = low[2] = $5; inodes[1] = $4; inodes[2] = $6 }
    {
      if ($3 < low[1]) low[1] = $3;
      if ($5 < low[2]) low[2] = $5;
      if ($4 < inodes[1]) inodes[1] = $4;
      if ($6 < inodes[2]) inodes[2] = $6;
    }
    END {
      if (NR == 0) exit 1;
      for (i = 1; i <= 2; i++) {
        printf "%s: starting free %.0f bytes; lowest sampled free %.0f bytes and %.0f inodes; peak additional use %.0f bytes; peak plus 1 GiB reserve %.0f bytes\n",
          (i == 1 ? "Docker filesystem" : "Work filesystem"), start[i], low[i], inodes[i],
          start[i] - low[i], start[i] - low[i] + reserve;
      }
    }' "$disk_log"
}
finish() {
  local status=$?
  if [[ -n "${monitor_pid:-}" ]]; then
    kill "$monitor_pid" 2>/dev/null || true
    wait "$monitor_pid" 2>/dev/null || true
  fi
  sample_disk "$phase" || true
  report_disk || true
  printf 'Disk samples (UTC, phase, Docker bytes/inodes, work bytes/inodes): %s\n' "$disk_log"
  if (( status != 0 )); then
    printf 'Release stopped during %s. Workspace: %s\n' "$phase" "$work" >&2
    printf 'The sampled peak on a failed run is a lower bound for this attempt.\n' >&2
  fi
  exit "$status"
}
trap finish EXIT
check_space() {
  local docker_free docker_inodes work_free work_inodes
  read -r docker_free docker_inodes work_free work_inodes <<< "$(disk_values)"
  sample_disk "$phase"
  if (( docker_free < reserve || work_free < reserve || docker_inodes == 0 || work_inodes == 0 )); then
    printf 'Low disk space or exhausted inodes before %s. Free bytes (Docker/work): %s/%s.\n' \
      "$phase" "$docker_free" "$work_free" >&2
    return 1
  fi
}
check_built_archives() (
  cd -- "$built"
  for name in dms-app.zip dms-host-bootstrap.tar.gz; do
    [[ -f "$name" && ! -L "$name" && -f "$name.sha256" && ! -L "$name.sha256" ]]
    [[ "$(sha256sum -- "$name")" == "$(<"$name.sha256")" ]]
  done
  [[ "$(stat -c %s dms-app.zip)" -le 500000000 ]]
  [[ "$(stat -c %s dms-host-bootstrap.tar.gz)" -le 67108864 ]]
)
check_space
if [[ "$(stat -c %d -- "$docker_root")" == "$(stat -c %d -- "$work")" ]]; then
  printf 'Docker and the work directory share a filesystem. Disk rows describe the same storage.\n'
fi
(
  while sleep 1; do sample_disk running || exit; done
) &
monitor_pid=$!

phase=input-checks
sha256sum --strict --check INPUT-SHA256SUMS >/dev/null
sha256sum INPUT-SHA256SUMS > "$work/evidence/input-manifest.sha256"
(
  cd inputs
  sha256sum --strict --check SHA256SUMS dms-postgres-layer-v1.zip.sha256 dms-migrations.zip.sha256
  unzip -tq dms-migrations.zip
  read -r expected_sql_hash sql_member < 0011_notification_outbox.sql.sha256
  [[ "$sql_member" == 'drizzle/0011_notification_outbox.sql' ]]
  sql_hash=$(unzip -p dms-migrations.zip "$sql_member" | sha256sum)
  [[ "$sql_hash" == "$expected_sql_hash  -" ]]
)

built="$work/built"
if [[ -n "$resume" ]]; then
  phase=resume-artifact-checks
  for dir in built evidence; do
    [[ -d "$resume/$dir" && ! -L "$resume/$dir" && -O "$resume/$dir" ]]
  done
  resume_manifest="$resume/evidence/input-manifest.sha256"
  [[ -f "$resume_manifest" && ! -L "$resume_manifest" && -O "$resume_manifest" ]]
  cmp -- "$work/evidence/input-manifest.sha256" "$resume_manifest"
  built="$resume/built"
  build_log="$resume/evidence/beanstalk-build.log"
  [[ -s "$build_log" && -f "$build_log" && ! -L "$build_log" && -O "$build_log" ]]
  check_built_archives
  cp -- "$build_log" "$work/evidence/beanstalk-build.log"
  printf 'Reusing the checksum-verified archives in %s.\n' "$built"
fi

phase=public-tooling-image
check_space
docker_clean buildx inspect --bootstrap
tooling_tag=dms-cloudshell-tooling:node26.15.1
docker_clean buildx build --builder default --platform linux/amd64 --progress plain --load \
  --tag "$tooling_tag" "$bundle/tooling" 2>&1 \
  | tee "$work/evidence/tooling.log"
tooling=$(docker_clean image inspect --format '{{.Id}}' "$tooling_tag")
[[ "$(docker_clean image inspect --format '{{.Os}}/{{.Architecture}}' "$tooling")" == 'linux/amd64' ]]
eb="$bundle/eb-context"
run=(run --rm --pull=never --platform linux/amd64 --entrypoint /bin/bash)

if [[ -z "$resume" ]]; then
  phase=public-inputs
  check_space
  docker_clean "${run[@]}" --user "$(id -u):$(id -g)" -e HOME=/tmp \
    --mount "type=bind,src=$eb/package.json,dst=/manifest/package.json,readonly" \
    --mount "type=bind,src=$eb/package-lock.json,dst=/manifest/package-lock.json,readonly" \
    --mount "type=bind,src=$eb/scripts/deployment/aws-build-inputs.mjs,dst=/manifest/aws-build-inputs.mjs,readonly" \
    --mount "type=bind,src=$bundle/fetch-public.sh,dst=/fetch-public.sh,readonly" \
    --mount "type=bind,src=$work/downloads,dst=/downloads" \
    "$tooling" /fetch-public.sh 2>&1 | tee "$work/evidence/public-inputs.log"

  phase=offline-beanstalk-build
  check_space
  docker_clean "${run[@]}" --network none \
    --mount "type=bind,src=$eb,dst=/context,readonly" \
    --mount "type=bind,src=$bundle/build-protected.sh,dst=/build-protected.sh,readonly" \
    --mount "type=bind,src=$work/downloads,dst=/downloads" \
    --mount "type=bind,src=$built,dst=/out" \
    "$tooling" /build-protected.sh 2>&1 | tee "$work/evidence/beanstalk-build.log"
fi

phase=offline-beanstalk-verification
check_space
check_built_archives
docker_clean "${run[@]}" --network none \
  --mount "type=bind,src=$eb,dst=/context,readonly" \
  --mount "type=bind,src=$bundle/verify-protected.sh,dst=/verify-protected.sh,readonly" \
  --mount "type=bind,src=$built,dst=/out,readonly" \
  "$tooling" /verify-protected.sh 2>&1 | tee "$work/evidence/beanstalk-verification.log"
# The verifier tests the extracted policy against the eight literal routes.
# Also require exact parity with the current reviewed build input.
(
  cd "$built"
  sha256sum --strict --check dms-app.zip.sha256 dms-host-bootstrap.tar.gz.sha256
  unzip -tq dms-app.zip
  [[ "$(unzip -p dms-app.zip Procfile)" == 'web: /etc/dms-aws-isolation/start-web' ]]
  tar -xOzf dms-host-bootstrap.tar.gz .platform/aws-isolation/session-policy.json \
    | diff - <(tr -d '\r' < "$eb/.platform/aws-isolation/session-policy.json")
)

phase=lambda-verification
check_space
runtime_parent=$(mktemp -d "$bundle/.runtime.XXXXXXXX")
runtime="$runtime_parent/extracted"
python3 -B scripts/deployment/stage-notification-runtime-check.py \
  --packages inputs --layer inputs/dms-postgres-layer-v1.zip --output "$runtime"
chmod -R a+rX "$runtime"
image='public.ecr.aws/lambda/nodejs:26@sha256:2d58cedb1f7e8006e034aafb31cc9321dedd3ebf8d9d35d47b0ace7a236a9136'
docker_clean pull --platform linux/amd64 "$image"
[[ "$(docker_clean image inspect --format '{{.Os}}/{{.Architecture}}' "$image")" == 'linux/amd64' ]]
common=(--rm --pull=never --network none --platform linux/amd64
  --entrypoint /var/lang/bin/node -w /var/task -e AWS_EC2_METADATA_DISABLED=true
  -e NODE_PATH=/opt/nodejs/node26/node_modules:/opt/nodejs/node_modules:/var/runtime/node_modules:/var/lang/lib/node_modules)
for fn in publisher handler; do
  layer_mount=()
  if [[ "$fn" == handler ]]; then
    layer_mount=(--mount "type=bind,src=$runtime/layer,dst=/opt,readonly")
  fi
  docker_clean run -i "${common[@]}" "${layer_mount[@]}" \
    --mount "type=bind,src=$runtime/dms-in-app-notification-$fn,dst=/var/task,readonly" \
    "$image" --input-type=module - "$fn" < verify-lambda-runtime.mjs \
    | tee "$work/evidence/$fn.runtime.log"
done
docker_clean run "${common[@]}" --mount "type=bind,src=$runtime/tests,dst=/var/task,readonly" \
  "$image" --test --test-reporter=tap in-app-notifications.test.mjs \
  | tee "$work/evidence/notification-tests.tap"
for expected in '# tests 9' '# pass 9' '# fail 0' '# cancelled 0' '# skipped 0' '# todo 0'; do
  grep -Fx -- "$expected" "$work/evidence/notification-tests.tap" >/dev/null
done

phase=final-archive
check_space
artifacts=(dms-app.zip dms-host-bootstrap.tar.gz dms-in-app-notification-publisher.zip
  dms-in-app-notification-handler.zip dms-postgres-layer-v1.zip dms-migrations.zip)
mkdir "$work/final"
if [[ -n "$resume" ]]; then
  check_built_archives
  cp -- "$built/dms-app.zip" "$built/dms-host-bootstrap.tar.gz" "$work/final/"
else
  mv -- "$built/dms-app.zip" "$built/dms-host-bootstrap.tar.gz" "$work/final/"
fi
for name in "${artifacts[@]:2}"; do
  cp "inputs/$name" "$work/final/"
done
(
  cd "$work/final"
  for name in "${artifacts[@]}"; do
    sha256sum -- "$name" > "$name.sha256"
  done
  cat -- "${artifacts[@]/%/.sha256}" > SHA256SUMS
  sha256sum --strict --check SHA256SUMS
)
tar -czf "$work/dms-deployment-artifacts.tar.gz" -C "$work" final evidence
(
  cd "$work"
  sha256sum dms-deployment-artifacts.tar.gz > dms-deployment-artifacts.tar.gz.sha256
)
printf '\nVerified artifacts: %s/final/\n' "$work"
printf 'CloudShell Actions > Download file (before ending the session):\n%s/dms-deployment-artifacts.tar.gz\n%s/dms-deployment-artifacts.tar.gz.sha256\n' "$work" "$work"
