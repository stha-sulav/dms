#!/bin/bash
set -euo pipefail

/usr/bin/systemctl daemon-reload
/usr/bin/systemctl enable dms-https-renew.service dms-https-renew.timer
/usr/bin/systemctl start --no-block dms-https-renew.timer dms-https-renew.service
