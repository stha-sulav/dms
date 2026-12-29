set -euo pipefail

cd "$(mktemp -d)"

cp -a /packages/mock-inputs/. .

mkdir node_modules

ln -s /packages/dms-photo-resize dms-photo-resize

ln -s /packages/dms-photo-operations/dms-photo-operations dms-photo-operations

ln -s /packages/dms-photo-operations/task2-shared task2-shared

ln -s /packages/dms-photo-operations/node_modules/sharp node_modules/sharp

node --test --test-reporter=tap task2-api.test.mjs