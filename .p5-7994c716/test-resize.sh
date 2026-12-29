set -euo pipefail

cd "$(mktemp -d)"

cp -a /packages/mock-inputs/. .

mkdir node_modules

ln -s /packages/dms-photo-resize dms-photo-resize

ln -s /packages/dms-photo-operations/dms-photo-operations dms-photo-operations

ln -s /packages/dms-photo-operations/task2-shared task2-shared

ln -s /packages/dms-photo-resize/node_modules/sharp node_modules/sharp

node --test --test-reporter=tap photo-resize.test.mjs