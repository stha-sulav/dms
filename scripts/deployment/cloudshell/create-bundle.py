"""Repackage checked CloudShell inputs with the current protected release gates."""

import gzip
import hashlib
import io
import re
import tarfile
from pathlib import Path, PurePosixPath

SCRIPTS = Path(__file__).resolve().parent
ROOT = SCRIPTS.parents[2]
ARTIFACTS = ROOT / "artifacts" / "aws"
ORIGINAL = "dms-cloudshell-release-build"
REVISED = f"{ORIGINAL}-notification-corrected"
ORIGINAL_SHA256 = "f3b5355d24d12b8309d2b2eb37065939d11804787180c19dafd41f68313ba91f"
REPLACEMENTS = (
    "README.md",
    "build-release.sh",
    "fetch-public.sh",
    "build-protected.sh",
    "verify-protected.sh",
    "tooling/Dockerfile",
)
RETIRED = ("eb-context/Dockerfile.aws", "eb-context/.dockerignore")
CONTEXT_REPLACEMENTS = (
    ".platform/aws-isolation/session-policy.json",
    "scripts/deployment/test-eb-aws-isolation.py",
    "scripts/deployment/verify-eb-https.mjs",
    "src/features/notifications/server/notification-outbox.test.ts",
)
RUNTIME_TEST = "aws/in-app-notifications.test.mjs"


def digest(contents):
    return hashlib.sha256(contents).hexdigest()


def release_inputs():
    original = (ARTIFACTS / f"{ORIGINAL}.tar.gz").read_bytes()
    if digest(original) != ORIGINAL_SHA256:
        raise ValueError("Original CloudShell archive checksum differs from the handoff")
    files = {}
    with tarfile.open(fileobj=io.BytesIO(original), mode="r:gz") as archive:
        for entry in archive:
            name = PurePosixPath(entry.name)
            if name.is_absolute() or ".." in name.parts or name.parts[0] != ORIGINAL:
                raise ValueError(f"Unexpected original archive path: {entry.name}")
            if entry.isdir():
                continue
            relative = name.relative_to(ORIGINAL).as_posix()
            if not entry.isfile() or relative in files:
                raise ValueError(f"Unexpected original archive entry: {entry.name}")
            files[relative] = (archive.extractfile(entry).read(), entry.mode)
    expected = {}
    ledger, _ = files.pop("INPUT-SHA256SUMS")
    for line in ledger.decode("ascii").splitlines():
        checksum, name = line.split("  ", 1)
        if not re.fullmatch(r"[0-9a-f]{64}", checksum) or name in expected:
            raise ValueError("Invalid original input checksum ledger")
        expected[name] = checksum
    if expected != {name: digest(data) for name, (data, _) in files.items()}:
        raise ValueError("Original input checksum ledger does not match the archive")
    for name in RETIRED:
        del files[name]
    for name in REPLACEMENTS:
        files[name] = ((SCRIPTS / name).read_bytes().replace(b"\r\n", b"\n"), 0o644)
    for name in CONTEXT_REPLACEMENTS:
        entry = f"eb-context/{name}"
        _, mode = files[entry]
        files[entry] = ((ROOT / name).read_bytes().replace(b"\r\n", b"\n"), mode)
    _, mode = files[RUNTIME_TEST]
    files[RUNTIME_TEST] = ((ROOT / RUNTIME_TEST).read_bytes().replace(b"\r\n", b"\n"), mode)
    return files


def main():
    target = ARTIFACTS / f"{REVISED}.tar.gz"
    sidecar = target.with_suffix(".gz.sha256")
    if target.exists() or sidecar.exists():
        raise FileExistsError("The revised bundle or its checksum already exists")
    files = release_inputs()
    ledger = "".join(f"{digest(data)}  {name}\n" for name, (data, _) in sorted(files.items()))
    files["INPUT-SHA256SUMS"] = (ledger.encode("ascii"), 0o644)
    output = io.BytesIO()
    with gzip.GzipFile(fileobj=output, mode="wb", mtime=0) as compressed:
        with tarfile.open(fileobj=compressed, mode="w") as archive:
            for name, (data, mode) in sorted(files.items()):
                entry = tarfile.TarInfo(f"{REVISED}/{name}")
                entry.size = len(data)
                entry.mode = mode
                archive.addfile(entry, io.BytesIO(data))
    data = output.getvalue()
    with target.open("xb") as file:
        file.write(data)
    checksum = f"{digest(data)}  {target.name}\n"
    with sidecar.open("x", encoding="ascii", newline="\n") as file:
        file.write(checksum)
    print(checksum, end="")


if __name__ == "__main__":
    main()
