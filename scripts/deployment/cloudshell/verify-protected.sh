#!/usr/bin/env bash
set -euo pipefail

cp /context/scripts/deployment/{verify-aws-app.mjs,dashboard-smoke-fixtures.mjs,verify-authenticated-dashboards.mjs} /tmp/
cp /context/scripts/deployment/{verify-eb-https.mjs,test-eb-https-recovery.py,test-eb-aws-isolation.py,eb-host-bootstrap.py,test-eb-host-bootstrap.py} /tmp/
mkdir /legacy-fixture /release
cp -a /context/.platform /legacy-fixture/.platform
find /legacy-fixture/.platform -type f -exec sed -i 's/\r$//' {} +

cd /out
sha256sum --strict -c dms-app.zip.sha256 dms-host-bootstrap.tar.gz.sha256
unzip -tq dms-app.zip
unzip -q dms-app.zip -d /release
mkdir -m 0700 /host
python3 -B -c 'import runpy; from pathlib import Path; m=runpy.run_path("/tmp/eb-host-bootstrap.py"); p=Path("/out/dms-host-bootstrap.tar.gz"); m["unpack"](m["verify_payload"](p, Path(str(p)+".sha256").read_text().split()[0]), Path("/host"))'
cd /release
python3 -B /tmp/test-eb-host-bootstrap.py -v
(cd /host && node /tmp/verify-eb-https.mjs)
python3 -B /tmp/test-eb-aws-isolation.py -v
/usr/bin/python3 -B /tmp/test-eb-https-recovery.py
chown -hR 1000:1000 /release
setpriv --reuid 1000 --regid 1000 --clear-groups node /tmp/verify-aws-app.mjs --protected
setpriv --reuid 1000 --regid 1000 --clear-groups node /tmp/verify-authenticated-dashboards.mjs
