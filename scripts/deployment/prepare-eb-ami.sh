#!/bin/bash
set -euo pipefail
umask 077
export PATH=/usr/sbin:/usr/bin:/sbin:/bin

if [[ $EUID -ne 0 || $# -ne 1 || ! $1 =~ ^[a-f0-9]{64}$ ]]; then
    echo 'Run as root from the protected release directory with the verified archive SHA-256.' >&2
    exit 1
fi

# This is a guard for a dedicated builder, not a scanner for arbitrary secrets.
for path in /var/app/current /var/app/staging /root/.aws /etc/letsencrypt +    /run/dms-aws-credentials /run/dms-eb-https /etc/dms-eb-https; do
    if [[ -e $path || -L $path ]]; then
        echo "Use a fresh, unconfigured EB platform image. Existing path: $path" >&2
        exit 1
    fi
done

rpm -q nginx systemd awscli-2 openssl ca-certificates >/dev/null
/usr/bin/python3 -I -B ./eb-host-bootstrap.py ./dms-host-bootstrap.tar.gz "$1" --stage-only
/usr/bin/python3 -I -B /etc/dms-aws-isolation/broker.py verify-static
test ! -e /run/dms-aws-credentials
test ! -e /run/dms-eb-https
test -z "$(find /etc/dms-eb-https/private -type f -print -quit)"
