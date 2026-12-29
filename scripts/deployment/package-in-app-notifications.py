"""Package the dedicated DMS notification functions without downloading dependencies."""

import argparse
import hashlib
from datetime import datetime, timezone
from pathlib import Path
from zipfile import ZIP_DEFLATED, ZipFile

ROOT = Path(__file__).resolve().parents[2]
SHARED = ("assertions.mjs", "notification-events.mjs")
FUNCTIONS = {
    "dms-in-app-notification-publisher": ("index.mjs",),
    "dms-in-app-notification-handler": ("index.mjs", "recipients.mjs"),
}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--ca-file", type=Path, required=True, help="Verified public RDS CA bundle")
    args = parser.parse_args()
    ca_path = args.ca_file.resolve(strict=True)
    if not ca_path.is_relative_to(ROOT):
        parser.error("Stage the public RDS CA bundle inside the project first")
    ca = ca_path.read_bytes()
    if b"-----BEGIN CERTIFICATE-----" not in ca or b"PRIVATE KEY-----" in ca:
        parser.error("The input must contain public RDS CA certificates only")

    timestamp = datetime.now(timezone.utc).strftime("%Y%m%dT%H%M%S%fZ")
    output = ROOT / "artifacts" / "aws" / f"in-app-notifications-{timestamp}"
    if not output.resolve().is_relative_to(ROOT):
        parser.error("The artifact directory must stay inside the project")
    output.mkdir(parents=True)
    hashes = []
    for function, files in FUNCTIONS.items():
        archive = output / f"{function}.zip"
        with ZipFile(archive, "x", ZIP_DEFLATED) as package:
            package.writestr("index.mjs", f'export {{ handler }} from "./{function}/index.mjs";\n')
            for filename in files:
                name = f"{function}/{filename}"
                package.write(ROOT / "aws" / name, name)
            for filename in SHARED:
                name = f"task2-shared/{filename}"
                package.write(ROOT / "aws" / name, name)
            if function.endswith("-handler"):
                package.writestr("us-east-1-bundle.pem", ca)
        with ZipFile(archive) as package:
            if package.testzip() is not None:
                raise RuntimeError(f"Archive integrity check failed for {archive.name}")
        hashes.append(f"{hashlib.sha256(archive.read_bytes()).hexdigest()}  {archive.name}\n")
    (output / "SHA256SUMS").write_text("".join(hashes), encoding="ascii", newline="\n")
    print(output)
    print("".join(hashes), end="")


if __name__ == "__main__":
    main()
