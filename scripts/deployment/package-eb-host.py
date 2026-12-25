"""Package the trusted host release independently of the application ZIP."""

import argparse
import base64
import hashlib
import io
import json
from pathlib import Path, PurePosixPath
import runpy
import stat
import tarfile
import textwrap
import zipfile


ROOT = Path(__file__).resolve().parents[2]
BOOTSTRAP = Path(__file__).with_name("eb-host-bootstrap.py")
BOOT = runpy.run_path(str(BOOTSTRAP))
APP_ROOTS = {".next", "Procfile", "certificates", "node_modules", "package.json", "public", "server.js"}
APP_LINKS = {
    ".next/node_modules/pg-587764f78a6c7a9c": "../../node_modules/pg",
    ".next/node_modules/sharp-20c6a5da84e2135f": "../../node_modules/sharp",
}


def digest(data):
    return hashlib.sha256(data).hexdigest()


def protected_input(path):
    for entry in (*reversed(path.relative_to(ROOT).parents), path.relative_to(ROOT)):
        info = (ROOT / entry).lstat()
        is_link = stat.S_ISLNK(info.st_mode) or getattr(info, "st_file_attributes", 0) & 0x400
        if is_link or (entry == path.relative_to(ROOT)
                       and (not stat.S_ISREG(info.st_mode) or info.st_nlink != 1)):
            raise ValueError(f"Unsafe artifact input: {entry}")
    return path.read_bytes()


def host_archive():
    import gzip

    buffer = io.BytesIO()
    with gzip.GzipFile(fileobj=buffer, mode="wb", mtime=0) as compressed:
        with tarfile.open(fileobj=compressed, mode="w", format=tarfile.USTAR_FORMAT) as archive:
            for name in sorted(BOOT["FILES"]):
                data = protected_input(ROOT / name).replace(b"\r\n", b"\n")
                entry = tarfile.TarInfo(name)
                entry.mode = 0o644
                entry.size = len(data)
                archive.addfile(entry, io.BytesIO(data))
    return buffer.getvalue()


def inline_file(name, data):
    encoded = "\n".join(textwrap.wrap(base64.b64encode(data).decode("ascii"), 100))
    return [f"base64 -d > {name} <<'DMS_ARTIFACT'", encoded, "DMS_ARTIFACT",
            f"printf '%s  %s\\n' '{digest(data)}' {name} | sha256sum --check --strict"]


def ssm_document(bootstrap, archive):
    script = [
        "set -eu", "umask 077", "PATH=/usr/sbin:/usr/bin:/sbin:/bin", "export PATH",
        'work=$(mktemp -d /var/lib/dms-ssm.XXXXXXXX)',
        "trap 'rm -f -- \"$work/eb-host-bootstrap.py\" \"$work/dms-host-bootstrap.tar.gz\"; rmdir -- \"$work\"' EXIT",
        'cd "$work"',
        *inline_file("eb-host-bootstrap.py", bootstrap),
        *inline_file("dms-host-bootstrap.tar.gz", archive),
        "case '{{ Mode }}' in",
        "  Install) set -- ;;",
        "  Activate) set -- --start-web ;;",
        "  *) exit 2 ;;",
        "esac",
        f'/usr/bin/python3 -I -B ./eb-host-bootstrap.py ./dms-host-bootstrap.tar.gz {digest(archive)} "$@"',
    ]
    document = {
        "schemaVersion": "2.2",
        "description": "Install the independently reviewed DMS host payload from pinned content.",
        "parameters": {"Mode": {"type": "String", "allowedValues": ["Install", "Activate"], "default": "Install"}},
        "mainSteps": [{"action": "aws:runShellScript", "name": "InstallTrustedDmsHost",
                       "inputs": {"timeoutSeconds": "900", "runCommand": script}}],
    }
    data = (json.dumps(document, indent=2) + "\n").encode("ascii")
    if len(data) >= 64 * 1024:
        raise ValueError("SSM document exceeds 64 KiB.")
    return data


def verify_app(path):
    data = protected_input(path)
    checksum = protected_input(path.with_suffix(".zip.sha256")).split()[0].decode("ascii")
    if digest(data) != checksum:
        raise ValueError("Reviewed application ZIP checksum mismatch.")
    with zipfile.ZipFile(io.BytesIO(data)) as archive:
        paths = set()
        roots = set()
        links = set()
        for member in archive.infolist():
            name = member.orig_filename.rstrip("/")
            parts = name.split("/")
            mode = member.external_attr >> 16
            if (not name or name in paths or "\\" in name or ":" in name or "\0" in name
                    or any(part in ("", ".", "..", ".platform", ".ebextensions", ".git", ".aws", ".npmrc",
                                       "credentials") or part == ".env" or part.startswith(".env.")
                           for part in (item.lower() for item in parts))
                    or stat.S_IFMT(mode) not in (0, stat.S_IFDIR, stat.S_IFREG, stat.S_IFLNK)
                    or mode & 0o7000 or member.flag_bits & 1):
                raise ValueError(f"Unsafe application ZIP member: {name}")
            if stat.S_ISLNK(mode):
                if name not in APP_LINKS or member.file_size > 100 or archive.read(member).decode() != APP_LINKS[name]:
                    raise ValueError(f"Unexpected application ZIP link: {name}")
                links.add(name)
            if name.lower().endswith((".pem", ".crt", ".key", ".p12", ".pfx", ".dump", ".backup", ".whl")):
                if name != "certificates/us-east-1-bundle.pem":
                    raise ValueError(f"Unauthorized input in application ZIP: {name}")
            paths.add(name)
            roots.add(PurePosixPath(name).parts[0])
        if (any(str(parent) in links for name in paths for parent in PurePosixPath(name).parents)
                or any(f"node_modules/{name}/package.json" not in paths for name in ("pg", "sharp"))
                or roots != APP_ROOTS or archive.testzip() is not None
                or archive.read("Procfile") != b"web: /etc/dms-aws-isolation/start-web\n"):
            raise ValueError("Application ZIP structure or protected launcher is incompatible.")
    return checksum


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("output", type=Path)
    parser.add_argument("--app", type=Path, required=True)
    args = parser.parse_args()
    app = args.app.absolute()
    checksum = verify_app(app)
    archive = host_archive()
    bootstrap = protected_input(BOOTSTRAP).replace(b"\r\n", b"\n")
    output = args.output
    output.mkdir()
    # Use a fresh directory and validate the exact archive with the installer.
    import tempfile

    with tempfile.TemporaryDirectory(dir=output) as staging:
        BOOT["unpack"](archive, Path(staging))
    files = {
        "dms-host-bootstrap.tar.gz": archive,
        "eb-host-bootstrap.py": bootstrap,
        "dms-host-provision.ssm.json": ssm_document(bootstrap, archive),
        "prepare-eb-ami.sh": protected_input(BOOTSTRAP.with_name("prepare-eb-ami.sh")).replace(b"\r\n", b"\n"),
    }
    for name, data in files.items():
        (output / name).write_bytes(data)
    (output / "SHA256SUMS").write_text(
        "".join(f"{digest(data)}  {name}\n" for name, data in sorted(files.items())),
        encoding="ascii", newline="\n",
    )
    print(f"Verified compatible application ZIP: {app}, SHA-256 {checksum}")
    for name in (*files, "SHA256SUMS"):
        data = (output / name).read_bytes()
        print(f"{output / name}\t{len(data)}\t{digest(data)}")


if __name__ == "__main__":
    main()
