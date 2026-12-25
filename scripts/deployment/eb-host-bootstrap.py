"""Install a verified DMS host payload as root. Run this script from trusted SSM input."""

import argparse
import gzip
import hashlib
import importlib.machinery
import importlib.util
import io
import json
import os
from pathlib import Path, PurePosixPath
import re
import stat
import subprocess
import tarfile
import tempfile


STATE = Path("/var/lib/dms-host-bootstrap")
HTTPS_APPROVAL = Path("/etc/dms-eb-https/private/recovery-approved")
HTTPS_RUNTIME = Path("/run/dms-eb-https")
LIMIT = 64 * 1024 * 1024
PLATFORM = ".platform/"
NGINX_FILES = ("dms-https.conf", "dms-proxy-buffers.conf", "elasticbeanstalk/dms-http.conf")
LEGACY_WEB_DROPIN_SHA256 = "bb85002ba5ac05e4d38b90f480e02db54113ad843d62760ea1390adc15769a4c"
HTTPS_FILES = ("configure", "run", "listener.conf", "redirect.inc", "recovery.py", "lineage.py")
HTTPS_UNITS = ("dms-https-renew.service", "dms-https-renew.timer")
FILES = {PLATFORM + name for name in (
    "aws-isolation/90-dms-aws-isolation.conf", "aws-isolation/activate",
    "aws-isolation/broker.py", "aws-isolation/dms-aws-credential-refresh.service",
    "aws-isolation/dms-aws-credential-refresh.timer", "aws-isolation/install",
    "aws-isolation/sdk-config", "aws-isolation/session-policy.json", "aws-isolation/start-web",
    "https/configure", "https/dms-https-renew.service", "https/dms-https-renew.timer",
    "https/install", "https/lineage.py", "https/listener.conf", "https/recovery.py",
    "https/redirect.inc", "https/run",
    "nginx/nginx.conf", "nginx/90-dms-proxy.conf",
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
    with gzip.GzipFile(fileobj=io.BytesIO(data)) as compressed:
        expanded = compressed.read(LIMIT + 1)
    if len(expanded) > LIMIT:
        raise Rejected("Expanded host archive exceeds the limit.")
    with tarfile.open(fileobj=io.BytesIO(expanded), mode="r:") as archive:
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
        padding = expanded[archive.offset:]
        if len(padding) < 1024 or padding.strip(b"\0"):
            raise Rejected("Host archive has invalid padding or trailing data.")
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


def verify_host(module, mode="verify-host"):
    command("/usr/bin/python3", "-I", "-B", str(module.STATE / "broker.py"), mode)


def activate_host(module):
    command("/usr/bin/systemctl", "start", "dms-aws-credential-refresh.service",
            "dms-aws-credential-refresh.timer", "nginx.service")
    verify_host(module)
    command("/usr/bin/systemctl", "start", "dms-https-renew.timer")


def installed_file(module, path):
    try:
        module.trusted_directory(path.parent)
    except FileNotFoundError:
        return None
    return module.optional_read(path)


def host_payload(module, source):
    web_dropins = module.PERSISTENT_UNITS / (module.WEB_UNIT + ".d")
    payload = list(module.isolation_payload(source / "aws-isolation", web_dropins))
    nginx = source / "nginx"
    proxy = module.STATE / "proxy"
    hashes = {}
    for path in (nginx / "nginx.conf", *(nginx / "conf.d" / name for name in NGINX_FILES)):
        data, _ = module.read_file(path)
        payload.append((proxy / path.name, data, 0o644))
        hashes[path.name] = hashlib.sha256(data).hexdigest()
    payload.append((proxy / "sha256.json", (json.dumps(hashes, sort_keys=True) + "\n").encode("ascii"), 0o644))
    proxy_dropin = module.PERSISTENT_UNITS / "nginx.service.d/90-dms-proxy.conf"
    payload.append((proxy_dropin, module.read_file(nginx / proxy_dropin.name)[0], 0o644))
    https = HTTPS_APPROVAL.parent.parent
    payload.extend(
        (https / name, module.read_file(source / "https" / name)[0],
         0o755 if name in ("configure", "run") else 0o644) for name in HTTPS_FILES
    )
    payload.extend(
        (module.UNITS / name, module.read_file(source / "https" / name)[0], 0o644)
        for name in HTTPS_UNITS
    )
    hashes = {str(path): hashlib.sha256(data).hexdigest() for path, data, _ in payload}
    payload.append((module.STATE / "static-sha256.json",
                    (json.dumps(hashes, sort_keys=True) + "\n").encode("ascii"), 0o644))
    return payload


def close_https_gate(module):
    module.close_gate(HTTPS_APPROVAL)
    try:
        module.trusted_directory(HTTPS_RUNTIME)
        active = HTTPS_RUNTIME / "active"
        info = active.lstat()
    except FileNotFoundError:
        return
    target = os.readlink(active) if stat.S_ISLNK(info.st_mode) else ""
    if info.st_uid != 0 or info.st_gid != 0 or not re.fullmatch(r"generation-[a-z0-9_]{8}", target):
        raise Rejected("Unsafe HTTPS runtime selector.")
    active.unlink()
    module.sync_directory(HTTPS_RUNTIME)


def prepare_https_directories(module):
    for path in (HTTPS_APPROVAL.parent.parent, HTTPS_APPROVAL.parent, HTTPS_APPROVAL.parent / "tmp"):
        module.trusted_directory(path.parent)
        path.mkdir(mode=0o700, exist_ok=True)
        module.trusted_directory(path)
        if stat.S_IMODE(path.stat().st_mode) != 0o700:
            raise Rejected("Unsafe HTTPS directory mode.")


def install_payload(stage, digest, stage_only=False, start_web=False):
    source = stage / ".platform"
    installer = source / "aws-isolation/install"
    loader = importlib.machinery.SourceFileLoader("dms_host_install", str(installer))
    module = importlib.util.module_from_spec(importlib.util.spec_from_loader(loader.name, loader))
    loader.exec_module(module)
    marker = STATE / "installed"
    ready = module.STATE / "ready"
    legacy = module.UNITS / (module.WEB_UNIT + ".d") / module.DROPIN
    try:
        web_state = module.systemctl("show", "--property=LoadState", "--value", module.WEB_UNIT,
                                     capture=True).strip()
        if web_state not in ("loaded", "not-found"):
            raise Rejected("Unexpected state for the generated web.service.")
        if stage_only and web_state == "loaded":
            raise Rejected("Static image preparation requires a host without web.service.")
        activate = web_state == "loaded"
        module.verify_platform(source)
        module.trusted_directory(module.PERSISTENT_UNITS)
        payload = host_payload(module, source)
        legacy_file = installed_file(module, legacy)
        matches = all([
            installed_file(module, path) == (data, mode) for path, data, mode in payload
        ])
        if (matches and legacy_file is None and installed_file(module, marker) == (digest, 0o600)
                and installed_file(module, ready) == (b"installed\n", 0o644)):
            try:
                verify_host(module, "verify-host" if activate else "verify-static")
            except subprocess.CalledProcessError:
                if activate:
                    # After a reboot or delayed EB registration, activate a
                    # valid static installation without discarding TLS approval.
                    verify_host(module, "verify-units")
                    activate_host(module)
                else:
                    raise
            if start_web and activate:
                command("/usr/bin/systemctl", "start", module.WEB_UNIT)
            return

        module.close_gate(ready)
        module.stop_web()
        for unit in (*reversed(HTTPS_UNITS), "dms-aws-credential-refresh.timer",
                     "dms-aws-credential-refresh.service"):
            if installed_file(module, module.UNITS / unit) is not None:
                command("/usr/bin/systemctl", "stop", unit)
        command("/usr/bin/systemctl", "stop", "nginx.service")
        close_https_gate(module)

        prepare_https_directories(module)
        module.ensure_directory(module.STATE, exact_mode=True)
        module.ensure_directory(module.STATE / "proxy", exact_mode=True)
        for path, data, mode in payload:
            if path.parent != HTTPS_APPROVAL.parent.parent:
                module.ensure_directory(path.parent)
            module.publish(path, data, mode)

        if legacy_file is not None:
            data, mode = legacy_file
            if mode != 0o644 or (data != payload[0][1]
                                 and hashlib.sha256(data).hexdigest() != LEGACY_WEB_DROPIN_SHA256):
                raise Rejected("Unexpected legacy web drop-in. Review it before migration.")
            module.close_gate(legacy)
        command(str(HTTPS_APPROVAL.parent.parent / "run"), "--prepare-only")
        command("/usr/bin/systemctl", "daemon-reload")
        verify_host(module, "verify-units" if activate else "verify-static")
        module.publish(marker, digest, 0o600)
        # This is a static installation receipt. Every web startup must still
        # verify the active proxy, restricted session and kernel controls.
        module.publish(ready, b"installed\n", 0o644)
        if activate:
            activate_host(module)
            if start_web:
                command("/usr/bin/systemctl", "start", module.WEB_UNIT)
    except BaseException:
        try:
            module.close_gate(ready)
        finally:
            try:
                module.stop_web()
            finally:
                command("/usr/bin/systemctl", "stop", "nginx.service")
        raise


def bootstrap(data, digest, stage_only=False, start_web=False):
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
            install_payload(stage, digest, stage_only, start_web)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("payload", type=Path)
    parser.add_argument("expected_sha256")
    modes = parser.add_mutually_exclusive_group()
    modes.add_argument("--stage-only", action="store_true", help="Prepare a clean image before web.service exists.")
    modes.add_argument("--start-web", action="store_true", help="Start the registered, verified application.")
    args = parser.parse_args()
    if os.geteuid() != 0:
        parser.exit(1, "DMS host bootstrap requires root.\n")
    try:
        bootstrap(verify_payload(args.payload, args.expected_sha256), args.expected_sha256.lower().encode("ascii"),
                  args.stage_only, args.start_web)
    except Rejected as error:
        parser.exit(1, f"DMS host bootstrap: {error}\n")
    except (OSError, subprocess.SubprocessError, tarfile.TarError, RuntimeError):
        parser.exit(1, "DMS host bootstrap failed. Check host file protection and the service journal.\n")


if __name__ == "__main__":
    main()
