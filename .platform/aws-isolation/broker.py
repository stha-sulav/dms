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
PERSISTENT_UNITS = Path("/usr/lib/systemd/system")
PROXY_FILES = ("nginx.conf", "dms-https.conf", "dms-proxy-buffers.conf", "dms-http.conf")
HTTPS_CONFIG = Path("/etc/dms-eb-https")
HTTPS_RUNTIME = Path("/run/dms-eb-https")
NGINX = "/usr/sbin/nginx"
PYTHON = "/usr/bin/python3 -I -B /etc/dms-aws-isolation/broker.py"
LAUNCHER = "/etc/dms-aws-isolation/start-web"
SYSTEM_ENV = {"PATH": "/usr/sbin:/usr/bin:/sbin:/bin", "LANG": "C"}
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


def unit_properties(unit, names):
    result = subprocess.run(
        ["/usr/bin/systemctl", "--no-pager", "show", "--all",
         *(f"--property={name}" for name in names), unit],
        env=SYSTEM_ENV, capture_output=True, check=True, timeout=5,
    )
    return dict(line.split("=", 1) for line in result.stdout.decode("ascii").splitlines())


def guarded_unit(unit, dropin, settings, commands, additional=()):
    properties = unit_properties(unit, (
        "LoadState", "NeedDaemonReload", "DropInPaths", "FragmentPath",
        "ExecCondition", "ExecStartPost", *settings, *commands, *additional,
    ))
    require(properties.get("LoadState") == "loaded")
    require(properties.get("NeedDaemonReload") == "no")
    expected = [str(PERSISTENT_UNITS / (unit + ".d") / dropin)] if dropin else []
    require(properties.get("DropInPaths", "").split() == expected)
    fragment = Path(properties["FragmentPath"])
    require(fragment.is_absolute())
    trusted_directory(fragment.parent)
    read_protected(fragment, 0o644, 0)
    require(not properties.get("ExecCondition") and not properties.get("ExecStartPost"))
    for name, value in settings.items():
        require(properties.get(name) == value)
    for name, alternatives in commands.items():
        # Accept only one of the reviewed argv sequences. Do not print unit properties.
        value = properties.get(name, "")
        entries = re.findall(r"\{ path=(\S+) ; argv\[\]=(.*?) ; ignore_errors=(\w+) ;", value)
        require(value.count("{ path=") == len(entries))
        require(all(path == argv.split(" ", 1)[0] and ignored == "no" for path, argv, ignored in entries))
        require(tuple(argv for _, argv, _ in entries) in alternatives)
    return properties


def verify_web_unit():
    properties = guarded_unit("web.service", "90-dms-aws-isolation.conf", {
        "User": "webapp", "NoNewPrivileges": "yes", "CapabilityBoundingSet": "",
        "AmbientCapabilities": "", "Delegate": "no", "ProtectControlGroups": "yes",
        "RestrictNamespaces": "yes", "PrivateTmp": "yes", "LimitCORE": "0",
        "KillMode": "control-group", "StandardInput": "null", "FileDescriptorStoreMax": "0",
        "IPAddressAllow": "", "Restart": "on-failure", "RestartUSec": "30s",
    }, {
        "ExecStart": [(LAUNCHER,), (f"/bin/sh -c {LAUNCHER}",), (f"/bin/bash -c {LAUNCHER}",)],
        "ExecStartPre": [("/usr/bin/test -f /etc/dms-aws-isolation/ready",
                          f"{PYTHON} activate-web", f"{PYTHON} verify-web")],
    }, ("IPAddressDeny", "TriggeredBy", "InaccessiblePaths", "Environment", "UnsetEnvironment"))
    require(not any(unit.endswith(".socket") for unit in properties["TriggeredBy"].split()))
    denied = {ipaddress.ip_network(value) for value in properties["IPAddressDeny"].split()}
    require({ipaddress.ip_network(IMDS), ipaddress.ip_network(IMDS6)} <= denied)
    paths = {path.lstrip("-") for path in properties["InaccessiblePaths"].split()}
    require({
        "/run/dbus/system_bus_socket", "/run/gssproxy.sock", "/run/gssproxy.default.sock",
        "/var/lib/amazon/ssm/ipc", "/run/amazon/ssm", "/run/systemd/private", "/run/user",
        "/run/docker.sock", "/run/containerd/containerd.sock", "/run/podman/podman.sock",
        "/var/lib/docker", "/var/lib/containerd", "/var/lib/containers",
        "/etc/dms-eb-https", "/run/dms-eb-https", "/etc/letsencrypt",
    } <= paths)
    require({f"{key}={value}" for key, value in EXPECTED_ENV.items()} <= set(properties["Environment"].split()))
    require(ALTERNATE_ENV <= set(properties["UnsetEnvironment"].split()))


def verify_proxy_files():
    directory = CONFIG / "proxy"
    trusted_directory(directory, 0o755, 0)
    hashes = parse_json(read_protected(directory / "sha256.json", 0o644, 0))
    require(set(hashes) == set(PROXY_FILES))
    for name in PROXY_FILES:
        data = read_protected(directory / name, 0o644, 0)
        require(data and len(data) <= MAX_BYTES and hashlib.sha256(data).hexdigest() == hashes[name])


def verify_tls_inputs():
    try:
        trusted_directory(HTTPS_RUNTIME, 0o700, 0)
    except FileNotFoundError:
        return
    active = HTTPS_RUNTIME / "active"
    try:
        info = active.lstat()
    except FileNotFoundError:
        return
    require(stat.S_ISLNK(info.st_mode) and info.st_uid == info.st_gid == 0)
    target = os.readlink(active)
    require(re.fullmatch(r"generation-[a-z0-9_]{8}", target))
    generation = HTTPS_RUNTIME / target
    trusted_directory(generation, 0o700, 0)
    trusted_directory(HTTPS_CONFIG / "private", 0o700, 0)
    require(read_protected(HTTPS_CONFIG / "private/recovery-approved", 0o600, 0) == b"")
    require({entry.name for entry in generation.iterdir()} ==
            {"listener.conf", "redirect.inc", "fullchain.pem", "privkey.pem"})
    for name in ("listener.conf", "redirect.inc"):
        require(read_protected(generation / name, 0o600, 0) ==
                read_protected(HTTPS_CONFIG / name, 0o644, 0))
    for name in ("fullchain.pem", "privkey.pem"):
        os.close(open_protected(generation / name, os.O_RDONLY, 0o600, 0))


def verify_nginx_unit():
    config = CONFIG / "proxy/nginx.conf"
    guarded_unit("nginx.service", "90-dms-proxy.conf", {
        "Type": "forking", "User": "root", "Group": "root",
        "PIDFile": "/run/dms-nginx/nginx.pid", "RuntimeDirectory": "dms-nginx",
        "RuntimeDirectoryMode": "0755", "UMask": "0022",
    }, {
        "ExecStartPre": [(f"{PYTHON} verify-nginx",)],
        "ExecStart": [(f"{NGINX} -c {config}",)],
        "ExecReload": [(f"{PYTHON} reload-nginx",)],
        "ExecStop": [("/usr/bin/kill -s QUIT $MAINPID",)],
    })


def verify_static_units():
    require(os.geteuid() == 0)
    verify_nginx_unit()
    for name in ("dms-aws-credential-refresh.service", "dms-aws-credential-refresh.timer",
                 "dms-https-renew.service", "dms-https-renew.timer"):
        guarded_unit(name, None, {"FragmentPath": f"/etc/systemd/system/{name}"}, {})


def verify_units():
    verify_static_units()
    verify_web_unit()


def verify_static_files():
    def verify_files(directory, entries):
        trusted_directory(directory)
        for name, digest in entries.items():
            mode = 0o755 if name in ("start-web", "activate", "run", "configure") else 0o644
            data = read_protected(directory / name, mode, 0)
            require(hashlib.sha256(data).hexdigest() == digest)

    files = parse_json(read_protected(CONFIG / "static-sha256.json", 0o644, 0))
    expected = {
        CONFIG: {"activate", "broker.py", "sdk-config", "session-policy.json", "start-web"},
        CONFIG / "proxy": {*PROXY_FILES, "sha256.json"},
        HTTPS_CONFIG: {"configure", "run", "listener.conf", "redirect.inc", "recovery.py", "lineage.py"},
        Path("/etc/systemd/system"): {
            "dms-aws-credential-refresh.service", "dms-aws-credential-refresh.timer",
            "dms-https-renew.service", "dms-https-renew.timer",
        },
        PERSISTENT_UNITS / "web.service.d": {"90-dms-aws-isolation.conf"},
        PERSISTENT_UNITS / "nginx.service.d": {"90-dms-proxy.conf"},
    }
    require(set(files) == {str(directory / name) for directory, names in expected.items() for name in names})
    for directory, names in expected.items():
        verify_files(directory, {name: files[str(directory / name)] for name in names})


def verify_nginx(reload=False):
    require(os.geteuid() == 0)
    require(read_protected(CONFIG / "ready", 0o644, 0) == b"installed\n")
    verify_static_files()
    verify_nginx_unit()
    verify_proxy_files()
    verify_tls_inputs()
    command = [NGINX, "-c", str(CONFIG / "proxy/nginx.conf")]
    subprocess.run([*command, "-t"], check=True, capture_output=True, env=SYSTEM_ENV, timeout=8)
    if reload:
        verify_nginx_master()
        subprocess.run([*command, "-s", "reload"], check=True, capture_output=True, env=SYSTEM_ENV, timeout=8)


def verify_nginx_master():
    properties = unit_properties("nginx.service", ("ActiveState", "MainPID"))
    require(properties.get("ActiveState") == "active")
    pid = properties.get("MainPID", "")
    require(re.fullmatch(r"[1-9][0-9]*", pid))
    with Path(f"/proc/{pid}/cmdline").open("rb") as stream:
        argv = stream.read(MAX_BYTES).rstrip(b"\0")
    expected = f"{NGINX} -c {CONFIG / 'proxy/nginx.conf'}".encode("ascii")
    require(argv in (expected.replace(b" ", b"\0"), b"nginx: master process " + expected))
    runtime = Path("/run/dms-nginx")
    trusted_directory(runtime, 0o755, 0)
    require(read_protected(runtime / "nginx.pid", 0o644, 0).strip() == pid.encode("ascii"))


def verify_cgroup():
    require(os.geteuid() == 0)
    verify_web_unit()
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


def verify_host():
    verify_units()
    verify_nginx()
    verify_nginx_master()
    credentials_for_app(RUNTIME, app_user().pw_gid, time.time(), load_policy())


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
    verify_proxy_files()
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
        elif mode == "activate-web":
            verify_host()
            verify_cgroup()
        elif mode == "verify-web":
            verify_web()
        elif mode == "verify-host":
            verify_host()
        elif mode == "verify-static":
            verify_static_files()
            verify_static_units()
        elif mode == "verify-nginx":
            verify_nginx()
        elif mode == "reload-nginx":
            verify_nginx(reload=True)
        elif mode == "verify-units":
            verify_static_files()
            verify_units()
        else:
            raise Rejected()
    except Exception:
        # Never serialize provider responses, subprocess errors or local exception data.
        label = {
            "prepare-runtime": "credential runtime directory is unsafe or unavailable",
            "refresh": "restricted session refresh failed",
            "credential-process": "restricted session unavailable",
            "verify-cgroup": "kernel cgroup IP filters unavailable",
            "activate-web": "web startup security verification failed",
            "verify-static": "static host verification failed",
            "verify-web": "web credential or metadata isolation check failed",
            "verify-host": "installed host controls or restricted session verification failed",
            "verify-nginx": "protected Nginx configuration validation failed",
            "reload-nginx": "protected Nginx reload failed",
            "verify-units": "host unit verification failed",
        }.get(mode, "invalid invocation")
        print(f"DMS AWS isolation: {label}.", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
