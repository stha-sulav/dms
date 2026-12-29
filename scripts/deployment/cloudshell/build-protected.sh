#!/usr/bin/env bash
set -euo pipefail
umask 022

# Only this disposable container holds the offline node_modules and Next.js build tree.
mkdir /app
cd /app
trap 'chown -R --reference=/downloads /downloads/npm-cache' EXIT
cp /context/package.json /context/package-lock.json .
npm ci --include=dev --include=optional --offline --no-audit --no-fund --cache /downloads/npm-cache
cp -a /context/{next.config.ts,tsconfig.json,biome.json,src,aws,public,scripts} .
node --input-type=module -e '
  import assert from "node:assert/strict";
  import { createReportReadHandler, handler } from "./aws/dms-report-read/index.mjs";
  import { inspectPhoto, photoKeys } from "./aws/task2-shared/photo-image.mjs";
  for (const fn of [createReportReadHandler, handler, inspectPhoto, photoKeys]) {
    assert.equal(typeof fn, "function");
  }'
npm run typecheck
./node_modules/.bin/biome check --vcs-enabled=false --formatter-enabled=false --assist-enabled=false \
  src/app/api/health/route.ts src/db/database-url.ts src/db/database-url.test.ts src/db/index.ts \
  scripts/deployment/*.mjs package.json
node --import tsx --import ./src/features/auth/server/session-test-setup.mjs --test \
  src/db/database-url.test.ts \
  src/features/auth/server/registration.test.ts \
  src/features/auth/server/email-verification.test.ts \
  src/features/auth/server/password-recovery.test.ts \
  src/features/auth/server/session.test.ts \
  src/features/authorization/role-policy.test.ts \
  src/features/notifications/server/notification-outbox.test.ts \
  src/features/users/server/profile-photo-image.test.ts
mkdir .build-inputs
cp -a /downloads/.build-inputs/{fonts,google-fonts.cjs} .build-inputs/
node scripts/deployment/aws-build-inputs.mjs build
node --test scripts/deployment/test-eb-aws-sdk.mjs

mv .next/standalone /app/bundle
mv .next/static /app/bundle/.next/static
mv public /app/bundle/public
cd /app/bundle
mkdir certificates
cp /downloads/.build-inputs/us-east-1-bundle.pem certificates/
for pkg in sharp @img/sharp-linux-x64 @img/sharp-libvips-linux-x64 @img/colour detect-libc semver; do
  mkdir -p "node_modules/$pkg"
  cp -a "/app/node_modules/$pkg/." "node_modules/$pkg/"
done
tr -d '\r' < /context/scripts/deployment/Procfile.protected > Procfile
zip -q -r -y /out/dms-app.zip .
test "$(stat -c %s /out/dms-app.zip)" -le 500000000

mkdir -p /host/.platform
cp -a /context/.platform/{aws-isolation,https,nginx} /host/.platform/
find /host/.platform -type f -exec sed -i 's/\r$//' {} +
tar --format=pax --mode='u=rwX,go=rX,go-w' -czf /out/dms-host-bootstrap.tar.gz -C /host .platform
test "$(stat -c %s /out/dms-host-bootstrap.tar.gz)" -le 67108864
cd /out
sha256sum dms-app.zip > dms-app.zip.sha256
sha256sum dms-host-bootstrap.tar.gz > dms-host-bootstrap.tar.gz.sha256
