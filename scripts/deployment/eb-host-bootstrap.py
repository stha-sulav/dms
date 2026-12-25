"""Install a verified DMS host payload as root. Run this script from trusted SSM input."""

import argparse
import hashlib
import importlib.machinery
import importlib.util
import io
import os
from pathlib import Path, PurePosixPath
import re
import stat
import subprocess
import tarfile
import tempfile


STATE = Path("/var/lib/dms-host-bootstrap")
HTTPS_APPROVAL = Path("/etc/dms-eb-https/private/recovery-approved")
LIMIT = 64 * 1024 * 1024
PLATFORM = ".platform/"
NGINX_FILES = ("dms-https.conf", "dms-proxy-buffers.conf", "elasticbeanstalk/dms-http.conf")
FILES = {PLATFORM + name for name in (
    "aws-isolation/90-dms-aws-isolation.conf", "aws-isolation/activate",
    "aws-isolation/broker.py", "aws-isolation/dms-aws-credential-refresh.service",
    "aws-isolation/dms-aws-credential-refresh.timer", "aws-isolation/install",
    "aws-isolation/sdk-config", "aws-isolation/session-policy.json", "aws-isolation/start-web",
    "https/configure", "https/dms-https-renew.service", "https/dms-https-renew.timer",
    "https/install", "https/lineage.py", "https/listener.conf", "https/recovery.py",
    "https/redirect.inc", "https/run",
    *(f"nginx/conf.d/{name}" for name in NGINX_FILES),
)}
DIRECTORIES = {str(parent) for name in FILES for parent in PurePosixPath(name).parents} - {"."}
ENV = {"PATH": "/usr/sbin:/usr/bin:/sbin:/bin", "LANG": "C"}


class Rejected(Exception):
    pass


def verify_payload(path, expected):
    if not re.fullmatch(r"[a-fA-F0-9]{64}", expected):
        raise Rejected("Supply the independently verified SHA256 digest.")
    with path.open("rb") as stream:
        data = stream.read(LIMIT + 1)
    if len(data) > LIMIT or hashlib.sha256(data).hexdigest() != expected.lower():
        raise Rejected("Host payload size or SHA256 verification failed.")
    return data


def unpack(data, directory):
    # Validate the entire archive before creating any archive-derived files.
    with tarfile.open(fileobj=io.BytesIO(data), mode="r:gz") as archive:
        members = {}
        total = 0
        for member in archive:
            name = member.name
            total += member.size
            if name in members or total > LIMIT or len(members) >= 256:
                raise Rejected("Host archive has duplicate entries or exceeds the limits.")
            if member.isdir():
                allowed = name in DIRECTORIES and member.size == 0
            else:
                allowed = member.type in (tarfile.REGTYPE, tarfile.AREGTYPE) and name in FILES and not member.sparse
            if not allowed or member.mode & 0o7022:
                raise Rejected("Host archive contains an unsafe or unexpected entry.")
            members[name] = member
        if not FILES <= members.keys():
            raise Rejected("Host archive is missing required files.")
        for name, member in members.items():
            if member.isdir():
                continue
            target = directory / name
            target.parent.mkdir(parents=True, exist_ok=True, mode=0o700)
            with archive.extractfile(member) as source, target.open("xb") as destination:
                destination.write(source.read())
            target.chmod(0o600)


def protect_directory(path):
    for parent in (*reversed(path.parents), path):
        info = parent.lstat()
        if not (stat.S_ISDIR(info.st_mode) and info.st_uid == info.st_gid == 0 and not info.st_mode & 0o022):
            raise Rejected("Unsafe bootstrap directory ownership or permissions.")


def command(*args):
    subprocess.run(args, env=ENV, check=True)


def install_payload(stage, digest):
    source = stage / ".platform"
    installer = source / "aws-isolation/install"
    loader = importlib.machinery.SourceFileLoader("dms_host_install", str(installer))
    module = importlib.util.module_from_spec(importlib.util.spec_from_loader(loader.name, loader))
    loader.exec_module(module)
    module.verify_platform(source)

    marker = STATE / "installed"
    ready = module.STATE / "ready"
    installed = module.optional_read(marker) == (digest, 0o600)
    if not installed or module.optional_read(ready) != (b"installed\n", 0o644):
        module.stop_web()
        module.close_gate(ready)
        approval = HTTPS_APPROVAL
        for path in (approval.parent.parent, approval.parent, approval.parent / "tmp"):
            if os.path.lexists(path):
                module.trusted_directory(path)
        if approval.parent.exists():
            module.trusted_directory(approval.parent)
            module.close_gate(approval)
        for unit in ("dms-https-renew.timer", "dms-https-renew.service"):
            if module.optional_read(module.UNITS / unit) is not None:
                command("/usr/bin/systemctl", "stop", unit)
        command("/usr/bin/python3", "-I", "-B", str(installer), "install-https", str(stage))
        command("/etc/dms-eb-https/run", "--prepare-only")
        installed = False

    nginx_changed = False
    for name in NGINX_FILES:
        target = Path("/etc/nginx/conf.d") / name
        content, _ = module.read_file(source / "nginx/conf.d" / name)
        module.ensure_directory(target.parent)
        if module.optional_read(target) != (content, 0o644):
            if not nginx_changed:
                module.stop_web()
            nginx_changed = True
            module.publish(target, content, 0o644)
    command("/usr/sbin/nginx", "-t")
    if nginx_changed:
        command("/usr/bin/systemctl", "restart", "nginx")
    if not installed:
        module.install(stage)
        module.publish(marker, digest, 0o600)
    # The service cannot read the backup or issue until the owner approves it.
    command("/usr/bin/systemctl", "enable", "dms-https-renew.service", "dms-https-renew.timer")
    command("/usr/bin/systemctl", "start", "--no-block", "dms-https-renew.timer")


def bootstrap(data, digest):
    import fcntl

    os.umask(0o077)
    protect_directory(STATE.parent)
    STATE.mkdir(mode=0o700, exist_ok=True)
    protect_directory(STATE)
    if stat.S_IMODE(STATE.stat().st_mode) != 0o700:
        raise Rejected("The bootstrap state directory must have mode 0700.")
    lock = STATE / "lock"
    fd = os.open(lock, os.O_CREAT | os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK, 0o600)
    with os.fdopen(fd, "rb") as stream:
        info = os.fstat(stream.fileno())
        if not (stat.S_ISREG(info.st_mode) and info.st_uid == info.st_gid == 0
                and info.st_nlink == 1 and stat.S_IMODE(info.st_mode) == 0o600):
            raise Rejected("Unsafe bootstrap lock.")
        fcntl.flock(stream, fcntl.LOCK_EX | fcntl.LOCK_NB)
        with tempfile.TemporaryDirectory(dir=STATE) as staging:
            stage = Path(staging)
            unpack(data, stage)
            install_payload(stage, digest)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("payload", type=Path)
    parser.add_argument("expected_sha256")
    args = parser.parse_args()
    if os.geteuid() != 0:
        parser.exit(1, "DMS host bootstrap requires root.\n")
    try:
        bootstrap(verify_payload(args.payload, args.expected_sha256), args.expected_sha256.lower().encode("ascii"))
    except Rejected as error:
        parser.exit(1, f"DMS host bootstrap: {error}\n")
    except (OSError, subprocess.SubprocessError, tarfile.TarError, RuntimeError):
        parser.exit(1, "DMS host bootstrap failed. Check host file protection and the service journal.\n")


if __name__ == "__main__":
    main()
