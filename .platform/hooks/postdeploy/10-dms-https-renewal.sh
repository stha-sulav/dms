#!/bin/bash
set -euo pipefail

systemctl daemon-reload
systemctl enable --now dms-https-renew.timer
