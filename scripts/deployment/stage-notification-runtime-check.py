"""Verify notification ZIPs and stage the exact extracted bytes for offline testing."""

import argparse
import hashlib
import re
import stat
from pathlib import Path, PurePosixPath
from shutil import copyfile
from zipfile import ZipFile


ROOT = Path(__file__).resolve().parents[2]
SHARED = ("task2-shared/assertions.mjs", "task2-shared/notification-events.mjs")
FUNCTIONS = {
    "dms-in-app-notification-publisher": ("index.mjs",),
    "dms-in-app-notification-handler": ("index.mjs", "recipients.mjs"),
}
LAYER_SHA256 = "c28508328b2b913df83dcd0b182992473fbb8e3748dc66d16201cae3202f695d"


def workspace_path(path):
    resolved = path.resolve()
    if not resolved.is_relative_to(ROOT):
        raise ValueError("Use inputs and output inside the isolated workspace")
    return resolved


def verified_zip(path, expected):
    with path.open("rb") as data:
        actual = hashlib.file_digest(data, "sha256").hexdigest()
    if actual != expected:
        raise ValueError(f"SHA-256 mismatch: {path.name}")
    print(f"{path.name} {path.stat().st_size} bytes {actual}")
    return ZipFile(path)


def entries(archive):
    seen = set()
    for entry in archive.infolist():
        name = PurePosixPath(entry.filename)
        if (
            name in seen or name.is_absolute() or ".." in name.parts
            or any(":" in part or "\\" in part for part in name.parts)
            or stat.S_ISLNK(entry.external_attr >> 16)
        ):
            raise ValueError("Invalid archive entry")
        seen.add(name)
        if not entry.is_dir():
            yield name.as_posix(), archive.read(entry)


def write_file(root, name, contents):
    path = root / name
    path.parent.mkdir(parents=True, exist_ok=True)
    with path.open("xb") as output:
        output.write(contents)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--packages", type=Path, required=True)
    parser.add_argument("--layer", type=Path, required=True)
    parser.add_argument("--output", type=Path, required=True)
    args = parser.parse_args()
    packages = workspace_path(args.packages)
    output = workspace_path(args.output)
    expected = {}
    for line in workspace_path(packages / "SHA256SUMS").read_text(encoding="ascii").splitlines():
        digest, filename = line.split("  ", 1)
        if not re.fullmatch("[0-9a-f]{64}", digest) or filename in expected:
            raise ValueError("Invalid checksum ledger")
        expected[filename] = digest
    if set(expected) != {f"{function}.zip" for function in FUNCTIONS}:
        raise ValueError("Unexpected checksum ledger entries")
    output.mkdir()
    for function, sources in FUNCTIONS.items():
        filename = f"{function}.zip"
        with verified_zip(workspace_path(packages / filename), expected[filename]) as archive:
            files = dict(entries(archive))
        source_names = (*SHARED, *(f"{function}/{name}" for name in sources))
        names = {"index.mjs", *source_names}
        if function.endswith("-handler"):
            names.add("us-east-1-bundle.pem")
        if files.keys() != names:
            raise ValueError(f"Unexpected Lambda ZIP contents: {filename}")
        if files["index.mjs"] != f'export {{ handler }} from "./{function}/index.mjs";\n'.encode():
            raise ValueError(f"Unexpected Lambda entry point: {filename}")
        ca = files.get("us-east-1-bundle.pem")
        if ca is not None and (b"BEGIN CERTIFICATE" not in ca or b"PRIVATE KEY" in ca):
            raise ValueError("Handler archive requires a public CA bundle")
        for name in source_names:
            if files[name] != workspace_path(ROOT / "aws" / name).read_bytes():
                raise ValueError(f"Source differs from ZIP: {name}")
            fixture = output / "tests" / name
            if not fixture.exists():
                write_file(output / "tests", name, files[name])
        for name, contents in files.items():
            write_file(output / function, name, contents)
    with verified_zip(workspace_path(args.layer), LAYER_SHA256) as archive:
        for name, contents in entries(archive):
            if name not in {"nodejs/package.json", "nodejs/package-lock.json"} and not name.startswith(
                "nodejs/node_modules/"
            ):
                raise ValueError("Unexpected PostgreSQL layer entry")
            write_file(output / "layer", name, contents)
    copyfile(ROOT / "aws/in-app-notifications.test.mjs", output / "tests/in-app-notifications.test.mjs")
    print("PASS Lambda archive checksums, entry allowlists, extracted sources and PostgreSQL layer")


if __name__ == "__main__":
    main()
