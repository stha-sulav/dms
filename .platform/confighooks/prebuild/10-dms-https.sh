#!/bin/bash
set -euo pipefail

# EB must establish provenance before it opens this hook. Validate the next
# executable and its ancestors before handing off to the platform verifier.
exec /usr/bin/python3 -I -B - <<'PY'
import os
from pathlib import Path
import stat
import sys

release = Path.cwd()
installer = release / ".platform/aws-isolation/install"
try:
    for directory in reversed(installer.parents):
        info = directory.lstat()
        if not (stat.S_ISDIR(info.st_mode) and info.st_uid == info.st_gid == 0
                and not info.st_mode & 0o022):
            raise ValueError(directory)
    info = installer.lstat()
    if not (stat.S_ISREG(info.st_mode) and info.st_uid == info.st_gid == 0
            and not info.st_mode & 0o022 and info.st_nlink == 1):
        raise ValueError(installer)
except (OSError, ValueError):
    sys.exit("DMS HTTPS prebuild: unsafe platform verifier path.")

os.execv(sys.executable, [sys.executable, "-I", "-B", str(installer),
                         "install-https", str(release)])
PY
