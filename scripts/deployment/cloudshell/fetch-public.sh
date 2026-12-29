#!/usr/bin/env bash
set -euo pipefail

# Only the two dependency manifests and the public downloader are mounted in this container.
cd "$(mktemp -d)"
cp /manifest/package.json /manifest/package-lock.json .
node -e '
  const lock = require("./package-lock.json");
  for (const item of Object.values(lock.packages)) {
    if (item.resolved && (new URL(item.resolved).origin !== "https://registry.npmjs.org" || !item.integrity)) {
      throw Error("Expected an integrity-locked public npm dependency");
    }
  }'
npm ci --include=dev --include=optional --ignore-scripts --no-audit --no-fund --cache /downloads/npm-cache
cd /downloads
node /manifest/aws-build-inputs.mjs download
