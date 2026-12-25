"""Root refresh, unprivileged credential_process, and web.service startup checks."""

import ctypes
from datetime import datetime, timezone
import errno
import hashlib
import http.client
import ipaddress
import json
import os
from pathlib import Path
import re
import socket
import stat
import subprocess
import sys
import tempfile
import time
import uuid

CONFIG = Path("/etc/dms-aws-isolation")
RUNTIME = Path("/run/dms-aws-credentials")
IMDS = "169.254.169.254"
IMDS6 = "fd00:ec2::254"
REGION = "us-east-1"
ACCOUNT = "018872551527"
ROLE = "LabRole"
AWS = "/usr/bin/aws"
SESSION_SECONDS = 3600
REFRESH_MARGIN = 600
MAX_BYTES = 32768
CACHE_NAME = "session.json"
EXPECTED_ENV = {
    "AWS_EC2_METADATA_DISABLED": "true",
    "AWS_PROFILE": "dms-web",
    "AWS_CONFIG_FILE": (CONFIG / "sdk-config").as_posix(),
    "AWS_SHARED_CREDENTIALS_FILE": "/dev/null",
}
ALTERNATE_ENV = {
    "AWS_ACCESS_KEY_ID", "AWS_SECRET_ACCESS_KEY", "AWS_ACCESS_KEY", "AWS_SECRET_KEY",
    "AWS_SESSION_TOKEN", "AWS_SECURITY_TOKEN", "AWS_CREDENTIAL_EXPIRATION", "AWS_DEFAULT_PROFILE",
    "AWS_ROLE_ARN", "AWS_ROLE_SESSION_NAME", "AWS_WEB_IDENTITY_TOKEN_FILE",
    "AWS_CONTAINER_CREDENTIALS_RELATIVE_URI", "AWS_CONTAINER_CREDENTIALS_FULL_URI",
    "AWS_CONTAINER_AUTHORIZATION_TOKEN", "AWS_CONTAINER_AUTHORIZATION_TOKEN_FILE",
    "AWS_EC2_METADATA_SERVICE_ENDPOINT", "AWS_EC2_METADATA_SERVICE_ENDPOINT_MODE",
    "AWS_LOGIN_CACHE_DIRECTORY", "AWS_CREDENTIAL_FILE", "AWS_CREDENTIAL_PROFILES_FILE", "BOTO_CONFIG",
}


class Rejected(Exception):
    pass


def require(condition):
    if not condition:
        raise Rejected()


def encoded(value):
    return json.dumps(value, separators=(",", ":"), ensure_ascii=True)


def parse_json(raw):
    def unique_pairs(pairs):
        result = dict(pairs)
        require(len(result) == len(pairs))
        return result

    require(len(raw) <= MAX_BYTES)
    value = json.loads(raw, object_pairs_hook=unique_pairs)
    require(type(value) is dict)
    return value


def expiration(value, now):
    require(type(value) is str and re.fullmatch(
        r"\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:Z|\+00:00)", value))
    expires = datetime.fromisoformat(value.replace("Z", "+00:00")).timestamp()
    require(now < expires <= now + 6 * 3600)
    return expires


def session_fields(value, now):
    require(type(value) is dict)
    access, secret, token = (
        value.get("AccessKeyId"), value.get("SecretAccessKey"), value.get("SessionToken")
    )
    require(type(access) is str and re.fullmatch(r"ASIA[A-Z0-9]{16}", access))
    require(type(secret) is str and re.fullmatch(r"[A-Za-z0-9/+]{40}", secret))
    require(type(token) is str and re.fullmatch(r"[!-~]{16,16384}", token))
    expires = expiration(value.get("Expiration"), now)
    return {
        "Version": 1, "AccessKeyId": access, "SecretAccessKey": secret,
        "SessionToken": token,
        "Expiration": datetime.fromtimestamp(expires, timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
    }, expires


def trusted_directory(path, mode=None, gid=None):
    for ancestor in (*reversed(path.parents), path):
        info = ancestor.lstat()
        require(stat.S_ISDIR(info.st_mode) and info.st_uid == 0 and not info.st_mode & 0o022)
    if mode is not None:
        require(stat.S_IMODE(info.st_mode) == mode and info.st_gid == gid)


def open_protected(path, flags, mode, gid):
    fd = os.open(path, flags | os.O_NOFOLLOW | os.O_NONBLOCK | os.O_CLOEXEC, mode)
    try:
        info = os.fstat(fd)
        require(stat.S_ISREG(info.st_mode) and info.st_uid == 0 and info.st_gid == gid
                and info.st_nlink == 1 and stat.S_IMODE(info.st_mode) == mode)
    except BaseException:
        os.close(fd)
        raise
    return fd


def read_protected(path, mode, gid):
    with os.fdopen(open_protected(path, os.O_RDONLY, mode, gid), "rb") as stream:
        return stream.read(MAX_BYTES + 1)


def load_policy():
    trusted_directory(CONFIG, 0o755, 0)
    policy = encoded(parse_json(read_protected(CONFIG / "session-policy.json", 0o644, 0)))
    require(len(policy) <= 2048)
    return policy


def app_user():
    import pwd

    user = pwd.getpwnam("webapp")
    require(user.pw_uid != 0 and user.pw_gid != 0)
    return user


def prepare_runtime(runtime, gid):
    trusted_directory(runtime.parent)
    try:
        runtime.mkdir(mode=0o700)
    except FileExistsError:
        pass
    info = runtime.lstat()
    if (stat.S_ISDIR(info.st_mode) and info.st_uid == 0 and info.st_gid in (0, gid)
            and stat.S_IMODE(info.st_mode) == 0o700):
        # Also complete a setup interrupted between mkdir, chown and chmod.
        os.chown(runtime, 0, gid, follow_symlinks=False)
        runtime.chmod(0o710)
    trusted_directory(runtime, 0o710, gid)


def read_cache(runtime, gid, now):
    try:
        raw = read_protected(runtime / CACHE_NAME, 0o640, gid)
    except FileNotFoundError:
        return None
    try:
        value = parse_json(raw)
        require(set(value) == {"PolicySha256", "Credentials"} and type(value["PolicySha256"]) is str
                and re.fullmatch(r"[a-f0-9]{64}", value["PolicySha256"]))
        fields, expires = session_fields(value["Credentials"], now)
        require(value["Credentials"] == fields and type(value["Credentials"]["Version"]) is int)
        return fields, expires, value["PolicySha256"]
    except (Rejected, ValueError):
        return None


def publish(runtime, gid, fields, policy_hash):
    # The app cannot list the directory or open a staged file while it is populated.
    fd, temporary = tempfile.mkstemp(prefix=".session-", dir=runtime)
    try:
        with os.fdopen(fd, "wb") as stream:
            stream.write(encoded({"Credentials": fields, "PolicySha256": policy_hash}).encode("ascii"))
            stream.flush()
            os.fchown(stream.fileno(), 0, gid)
            os.fchmod(stream.fileno(), 0o640)
            os.fsync(stream.fileno())
        os.replace(temporary, runtime / CACHE_NAME)
    finally:
        Path(temporary).unlink(missing_ok=True)


def metadata(method, path, headers):
    # A literal IP and a direct connection exclude proxy, DNS and redirect sources.
    connection = http.client.HTTPConnection(IMDS, timeout=3)
    try:
        connection.request(method, path, headers=headers)
        with connection.getresponse() as response:
            require(response.status == 200)
            data = response.read(MAX_BYTES + 1)
            require(len(data) <= MAX_BYTES)
            return data
    finally:
        connection.close()


def assume_role(policy, request=metadata, run=subprocess.run, clock=time.time):
    token = request("PUT", "/latest/api/token", {"X-aws-ec2-metadata-token-ttl-seconds": "60"}).decode("ascii")
    require(re.fullmatch(r"[!-~]{16,4096}", token))
    source = parse_json(request("GET", f"/latest/meta-data/iam/security-credentials/{ROLE}",
                                {"X-aws-ec2-metadata-token": token}))
    require(source.get("Code") == "Success")
    original, _ = session_fields({**source, "SessionToken": source.get("Token")}, clock())
    name = "dms-web-" + uuid.uuid4().hex
    payload = {
        "RoleArn": f"arn:aws:iam::{ACCOUNT}:role/{ROLE}",
        "RoleSessionName": name,
        "DurationSeconds": SESSION_SECONDS,
        "Policy": policy,
    }
    result = run(
        [AWS, "sts", "assume-role", "--region", REGION, "--endpoint-url", f"https://sts.{REGION}.amazonaws.com",
         "--output", "json", "--no-cli-pager", "--cli-connect-timeout", "4", "--cli-read-timeout", "6",
         "--cli-input-json", encoded(payload)],
        stdin=subprocess.DEVNULL,
        env={"HOME": "/nonexistent", "PATH": "/usr/bin:/bin", "LANG": "C", "AWS_CONFIG_FILE": "/dev/null",
             "AWS_SHARED_CREDENTIALS_FILE": "/dev/null", "AWS_EC2_METADATA_DISABLED": "true",
             "AWS_MAX_ATTEMPTS": "1", "AWS_CLI_AUTO_PROMPT": "off", "AWS_IGNORE_CONFIGURED_ENDPOINT_URLS": "true",
             "AWS_ACCESS_KEY_ID": original["AccessKeyId"], "AWS_SECRET_ACCESS_KEY": original["SecretAccessKey"],
             "AWS_SESSION_TOKEN": original["SessionToken"]},
        capture_output=True, timeout=14, check=False,
    )
    require(result.returncode == 0)
    response = parse_json(result.stdout)
    identity = response.get("AssumedRoleUser")
    require(type(identity) is dict and identity.get("Arn") == f"arn:aws:sts::{ACCOUNT}:assumed-role/{ROLE}/{name}")
    role_id = identity.get("AssumedRoleId")
    require(type(role_id) is str and re.fullmatch(r"AROA[A-Z0-9]+:" + name, role_id))
    now = clock()
    fields, expires = session_fields(response.get("Credentials"), now)
    require(now + SESSION_SECONDS - 120 <= expires <= now + SESSION_SECONDS + 120)
    require(fields["AccessKeyId"] != original["AccessKeyId"])
    return fields


def refresh(runtime, gid, policy, assume=assume_role, clock=time.time, pause=time.sleep):
    import fcntl

    policy_hash = hashlib.sha256(policy.encode("ascii")).hexdigest()
    prepare_runtime(runtime, gid)
    with os.fdopen(open_protected(runtime / "refresh.lock", os.O_WRONLY | os.O_CREAT, 0o600, 0), "wb") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        cached = read_cache(runtime, gid, clock())
        if cached and cached[2] == policy_hash and cached[1] > clock() + REFRESH_MARGIN:
            return "fresh"
        for delay in (0, 1, 3):
            pause(delay)
            try:
                fields = assume(policy)
            except (Rejected, OSError, ValueError, http.client.HTTPException, subprocess.SubprocessError):
                continue
            publish(runtime, gid, fields, policy_hash)
            return "published"
        if cached and cached[2] == policy_hash and cached[1] > clock():
            return "retained"
        raise Rejected()


def credentials_for_app(runtime, gid, now, policy):
    trusted_directory(runtime, 0o710, gid)
    cached = read_cache(runtime, gid, now)
    require(cached is not None and cached[2] == hashlib.sha256(policy.encode("ascii")).hexdigest())
    return cached[0]


class BpfQuery(ctypes.Structure):
    # Linux union bpf_attr, BPF_PROG_QUERY. A zero-length list requests the count.
    _fields_ = [("fd", ctypes.c_uint32), ("attach_type", ctypes.c_uint32), ("flags", ctypes.c_uint32),
                ("attach_flags", ctypes.c_uint32), ("ids", ctypes.c_uint64), ("count", ctypes.c_uint32)]


def verify_cgroup():
    require(os.geteuid() == 0)
    rules = subprocess.run(
        ["/usr/bin/systemctl", "--no-pager", "show", "-p", "IPAddressAllow", "-p", "IPAddressDeny",
         "-p", "TriggeredBy", "web.service"],
        env={"PATH": "/usr/bin:/bin", "LANG": "C"}, capture_output=True, check=True, timeout=5,
    ).stdout.decode("ascii")
    properties = dict(line.split("=", 1) for line in rules.splitlines())
    require(properties.get("IPAddressAllow") == "")
    require(not any(unit.endswith(".socket") for unit in properties["TriggeredBy"].split()))
    denied = {ipaddress.ip_network(value) for value in properties["IPAddressDeny"].split()}
    require({ipaddress.ip_network(IMDS), ipaddress.ip_network(IMDS6)} <= denied)
    group = Path("/proc/self/cgroup").read_text(encoding="ascii").strip()
    require(re.fullmatch(r"0::(?:/[A-Za-z0-9_.@-]+)*/web\.service", group))
    group_dir = Path("/sys/fs/cgroup") / group.removeprefix("0::/")
    syscall_number = {"x86_64": 321, "aarch64": 280}.get(os.uname().machine)
    require(syscall_number is not None)
    fd = os.open(group_dir, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW | os.O_CLOEXEC)
    try:
        syscall = ctypes.CDLL(None).syscall
        syscall.restype = ctypes.c_long
        for attach_type in (0, 1):  # BPF_CGROUP_INET_INGRESS and BPF_CGROUP_INET_EGRESS
            query = BpfQuery(fd=fd, attach_type=attach_type)
            require(syscall(syscall_number, 16, ctypes.byref(query), ctypes.sizeof(query)) == 0 and query.count > 0)
    finally:
        os.close(fd)


def verify_packet_filter(family, address, optional_route=False):
    # A cgroup egress denial returns EPERM on send. This datagram contains no
    # data or IMDS request. A TCP timeout would also occur with no filter.
    try:
        with socket.socket(family, socket.SOCK_DGRAM) as connection:
            connection.sendto(b"", (address, 80))
    except OSError as error:
        if error.errno == errno.EPERM:
            return
        if optional_route and error.errno in (errno.EAFNOSUPPORT, errno.ENETUNREACH, errno.EADDRNOTAVAIL):
            print("DMS AWS isolation: IPv6 metadata route unavailable; packet denial requires EC2 validation.", file=sys.stderr)
            return
        raise
    raise Rejected()


def verify_web():
    user = app_user()
    require(os.geteuid() == user.pw_uid and os.getegid() == user.pw_gid)
    require(all(os.environ.get(key) == value for key, value in EXPECTED_ENV.items()))
    require(not ALTERNATE_ENV.intersection(os.environ))
    verify_platform_tree(CONFIG)
    trusted_directory(CONFIG, 0o755, 0)
    require(read_protected(CONFIG / "ready", 0o644, 0) == b"installed\n")
    require(re.fullmatch(r"0::(?:/[A-Za-z0-9_.@-]+)*/web\.service",
                         Path("/proc/self/cgroup").read_text(encoding="ascii").strip()))
    nginx = Path("/etc/nginx/conf.d")
    for name in ("dms-https.conf", "dms-proxy-buffers.conf", "elasticbeanstalk/dms-http.conf"):
        target = nginx / name
        trusted_directory(target.parent)
        require(read_protected(target, 0o644, 0))
    config = read_protected(CONFIG / "sdk-config", 0o644, 0)
    require(config == b"[profile dms-web]\ncredential_process = /usr/bin/python3 -I -B /etc/dms-aws-isolation/broker.py credential-process\n")
    verify_packet_filter(socket.AF_INET, IMDS)
    verify_packet_filter(socket.AF_INET6, IMDS6, optional_route=True)
    credentials_for_app(RUNTIME, user.pw_gid, time.time(), load_policy())


def verify_platform_tree(platform):
    # The checked paths belong to the host. EB can own the application tree as webapp.
    trusted_directory(platform)
    require(platform.lstat().st_gid == 0)
    require(all(ancestor.lstat().st_gid == 0 for ancestor in platform.parents))

    def raise_error(error):
        raise error

    for directory, children, files in os.walk(platform, onerror=raise_error):
        for name in children + files:
            info = (Path(directory) / name).lstat()
            require(info.st_uid == info.st_gid == 0 and not info.st_mode & 0o022)
            require(stat.S_ISDIR(info.st_mode) or (stat.S_ISREG(info.st_mode) and info.st_nlink == 1))


def main(args):
    mode = args[0] if len(args) == 1 else "invalid"
    try:
        if mode == "prepare-runtime":
            require(os.geteuid() == 0)
            os.umask(0o077)
            prepare_runtime(RUNTIME, app_user().pw_gid)
        elif mode == "refresh":
            require(os.geteuid() == 0)
            os.umask(0o077)
            outcome = refresh(RUNTIME, app_user().pw_gid, load_policy())
            if outcome == "retained":
                print("DMS AWS isolation: refresh failed; retaining the unexpired session.", file=sys.stderr)
        elif mode == "credential-process":
            print(encoded(credentials_for_app(RUNTIME, app_user().pw_gid, time.time(), load_policy())))
        elif mode == "verify-cgroup":
            verify_cgroup()
        elif mode == "verify-web":
            verify_web()
        else:
            raise Rejected()
    except Exception:
        # Never serialize provider responses, subprocess errors or local exception data.
        label = {
            "prepare-runtime": "credential runtime directory is unsafe or unavailable",
            "refresh": "restricted session refresh failed",
            "credential-process": "restricted session unavailable",
            "verify-cgroup": "kernel cgroup IP filters unavailable",
            "verify-web": "web credential or metadata isolation check failed",
        }.get(mode, "invalid invocation")
        print(f"DMS AWS isolation: {label}.", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
