"""Recover DMS HTTPS. Called only through the root-owned, locked runner."""
import hashlib
import http.client
import json
import os
import shutil
import socket
import ssl
import stat
import subprocess
import sys
import time
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Optional
from tempfile import NamedTemporaryFile, TemporaryDirectory, mkdtemp
from urllib.error import URLError
from urllib.request import ProxyHandler, Request, build_opener
from uuid import uuid4

from lineage import (
    IP, LIMIT, Failure, Material, command, decode, dumps, exact, generate, inspect_certificate,
    loads, matches, read, require, trusted_dir, write_private,
)


REGION = "us-east-1"
ACCOUNT = "018872551527"
ARN = f"arn:aws:secretsmanager:{REGION}:{ACCOUNT}:secret:dms/https/{IP}-z8DXgn"
INITIAL_VERSION = hashlib.sha256(f"{ARN}:initial".encode()).hexdigest()
VERSION_ID = r"[A-Za-z0-9-]{32,64}"
BASE = Path("/etc/dms-eb-https")
RUNTIME = Path("/run/dms-eb-https")
LEGACY = Path("/etc/letsencrypt")
SECRET_TMP = BASE / "private/tmp"
BACKOFF = (0, 3, 8, 16, 30, 45)


class TemporaryFailure(Failure):
    """A bounded readiness/read retry may succeed."""


class Aws:
    def call(self, service, operation, **fields):
        args = ["/usr/bin/aws", service, operation, "--region", REGION, "--output", "json",
                "--no-cli-pager", "--no-paginate", "--cli-connect-timeout", "4", "--cli-read-timeout", "7",
                "--cli-input-json"]
        options = {"stdin": subprocess.DEVNULL, "capture_output": True, "timeout": 20, "check": False}
        try:
            if "SecretString" in fields:
                # The CLI needs a named file on AL2023. The key never appears in argv.
                with TemporaryDirectory(dir=SECRET_TMP) as directory:
                    payload = Path(directory) / "request.json"
                    write_private(payload, dumps(fields))
                    response = subprocess.run([*args, f"file://{payload}"], **options)
            else:
                response = subprocess.run([*args, dumps(fields)], **options)
        except subprocess.TimeoutExpired:
            raise TemporaryFailure(f"AWS {operation} timed out.") from None
        if response.returncode:
            error = response.stderr.decode("ascii", errors="ignore")
            if "AccessDenied" in error or "UnauthorizedOperation" in error:
                raise Failure(f"AWS {operation} denied. Check the instance profile and secret policy.")
            if any(word in error for word in ("Could not connect", "timed out", "Unable to locate credentials",
                                               "Throttling", "InternalServiceError", "ConnectionClosed")):
                raise TemporaryFailure(f"AWS {operation} is temporarily unavailable.")
            raise Failure(f"AWS {operation} failed. Check the ARN, version labels, KMS and AWS permissions.")
        try:
            result = json.loads(response.stdout)
        except ValueError:
            raise Failure(f"Invalid JSON from AWS {operation}.") from None
        require(isinstance(result, dict), f"Unexpected AWS {operation} response.")
        return result

    def identity(self, operation, **fields):
        response = self.call("secretsmanager", operation, SecretId=ARN, **fields)
        require(response.get("ARN") == ARN, "Secrets Manager returned an unexpected ARN.")
        return response

    def versions(self):
        description = self.identity("describe-secret")
        require(not description.get("DeletedDate") and not description.get("RotationEnabled"),
                "The HTTPS secret is scheduled for deletion or has managed rotation enabled.")
        stages = description.get("VersionIdsToStages", {})
        require(isinstance(stages, dict) and all(matches(VERSION_ID, version) and type(labels) is list
                                                for version, labels in stages.items()),
                "Unexpected secret version metadata.")
        result = {}
        token = None
        for _ in range(5):
            page = self.identity("list-secret-version-ids", IncludeDeprecated=True, MaxResults=100,
                                 **({"NextToken": token} if token else {}))
            items = page.get("Versions")
            require(type(items) is list, "Missing secret version listing. An empty secret could not be confirmed.")
            for item in items:
                require(isinstance(item, dict), "Invalid secret version listing.")
                version = item.get("VersionId")
                labels = item.get("VersionStages", [])
                require(matches(VERSION_ID, version) and version not in result and type(labels) is list
                        and all(type(label) is str for label in labels), "Invalid secret version listing.")
                result[version] = labels
            token = page.get("NextToken")
            if not token:
                break
        require(not token, "Secret version listing exceeded the recovery limit.")
        listed = [v for v in result if "AWSCURRENT" in result[v]]
        described = [v for v in stages if "AWSCURRENT" in stages[v]]
        if listed != described or not set(stages).issubset(result):
            raise TemporaryFailure("Secret version metadata is inconsistent. Retry after AWS propagation.")
        require(len(listed) <= 1, "Multiple AWSCURRENT versions were reported.")
        return result, next(iter(listed), None)

    def get(self, version):
        response = self.identity("get-secret-value", VersionId=version, VersionStage="AWSCURRENT")
        require(response.get("VersionId") == version and "AWSCURRENT" in response.get("VersionStages", [])
                and "SecretBinary" not in response and isinstance(response.get("SecretString"), str),
                "Unexpected secret version or payload type.")
        return response["SecretString"]

    def put(self, version, raw, stage):
        require(len(raw.encode("utf-8")) <= LIMIT, "Backup exceeds 65,536 bytes.")
        response = self.identity("put-secret-value", ClientRequestToken=version, SecretString=raw,
                                 VersionStages=[stage])
        require(response.get("VersionId") == version, "Unexpected Secrets Manager write response.")

    def promote(self, version, previous):
        self.identity("update-secret-version-stage", VersionStage="AWSCURRENT", MoveToVersionId=version,
                      **({"RemoveFromVersionId": previous} if previous else {}))

    def initial(self, raw):
        # A fixed token arbitrates competing initial writers. A private stage
        # keeps a racing writer from moving someone else's AWSCURRENT.
        self.put(INITIAL_VERSION, raw, "DMSInitial")
        versions, current = self.versions()
        require(set(versions) == {INITIAL_VERSION} and current in (None, INITIAL_VERSION),
                "The secret changed during initialization. Review version metadata.")
        if current is None:
            self.promote(INITIAL_VERSION, None)
        require(self.get(INITIAL_VERSION) == raw, "Initial secret readback did not match.")

    def publish(self, raw, previous, certificate):
        if previous is None:
            self.initial(raw)
            return INITIAL_VERSION
        # The retry token depends on this certificate and its base version.
        # CAS on AWSCURRENT prevents promoting over a concurrent newer backup.
        version = hashlib.sha256(previous.encode("ascii") + certificate.der).hexdigest()
        self.put(version, raw, "DMSCandidate")
        self.promote(version, previous)
        require(self.get(version) == raw, "Backup readback did not match.")
        return version


def log(message):
    print(f"DMS HTTPS: {message}", flush=True)


def retry(operation):
    for delay in BACKOFF:
        time.sleep(delay)
        try:
            return operation()
        except TemporaryFailure as error:
            log(str(error))
    raise Failure("Readiness retries exhausted. Check the journal and rerun the renewal service.")


def request(url, method="GET", headers=None):
    opener = build_opener(ProxyHandler({}))
    with opener.open(Request(url, method=method, headers=headers or {}), timeout=4) as response:
        return response.read(LIMIT + 1)


def identity_document():
    base = "http://169.254.169.254/latest"
    try:
        token = request(f"{base}/api/token", "PUT", {"X-aws-ec2-metadata-token-ttl-seconds": "60"}).decode("ascii")
        document = json.loads(request(f"{base}/dynamic/instance-identity/document",
                                      headers={"X-aws-ec2-metadata-token": token}))
    except (URLError, OSError, ValueError):
        raise TemporaryFailure("IMDSv2 identity is unavailable.") from None
    require(document.get("region") == REGION and document.get("accountId") == ACCOUNT
            and matches(r"i-[a-f0-9]{8,32}", document.get("instanceId")),
            "EC2 identity is outside the expected account or region.")
    return document["instanceId"]


def check_assignment(aws):
    instance = identity_document()
    addresses = aws.call("ec2", "describe-addresses", PublicIps=[IP]).get("Addresses")
    if not (isinstance(addresses, list) and len(addresses) == 1 and addresses[0].get("PublicIp") == IP
            and addresses[0].get("InstanceId") == instance and addresses[0].get("AssociationId", "").startswith("eipassoc-")):
        raise TemporaryFailure("The Elastic IP is not associated with this instance. Check EC2 Elastic IPs.")


@dataclass(frozen=True)
class Remote:
    version: Optional[str]
    material: Optional[Material]
    invalid: bool = False


def read_remote(aws, inspect):
    versions, current = aws.versions()
    if not versions:
        return Remote(None, None)
    require(current, "Secret has versions without AWSCURRENT. Owner recovery is required.")
    raw = aws.get(current)
    try:
        value = loads(raw)
        if (current == INITIAL_VERSION and exact(value, "initial", "ip") and value["ip"] == IP
                and matches(r"[a-f0-9]{32}", value["initial"])):
            return Remote(current, None)
        return Remote(current, decode(raw, inspect))
    except Failure:
        return Remote(current, None, invalid=True)


def exists(path):
    try:
        path.lstat()
        return True
    except FileNotFoundError:
        return False


def verified_https(certificate):
    try:
        with socket.create_connection(("127.0.0.1", 443), timeout=2) as connection:
            with ssl.create_default_context(cadata=certificate.pem).wrap_socket(connection, server_hostname=IP) as tls:
                if tls.getpeercert(binary_form=True) != certificate.der:
                    return False
                tls.sendall(f"GET /api/health HTTP/1.1\r\nHost: {IP}\r\nConnection: close\r\n\r\n".encode("ascii"))
                response = http.client.HTTPResponse(tls)
                response.begin()
                return response.status == 200
    except (OSError, http.client.HTTPException):
        return False


class Host:
    def __init__(self, state=BASE, runtime=RUNTIME, legacy=LEGACY, assignment=None):
        self.state = state
        self.private = state / "private"
        self.snapshot = self.private / "self-signed.json"
        self.pending = self.private / "pending-self-signed.json"
        self.opt_in = self.private / "generate-self-signed"
        self.rotation = self.private / "replace-self-signed"
        self.runtime = runtime
        self.legacy = legacy
        self.assignment = assignment

    def verify_assignment(self):
        if self.assignment is not None:
            self.assignment()

    def inspect(self, pem, key):
        return inspect_certificate(pem, key, self.private)

    def local(self):
        if not exists(self.snapshot):
            return None
        try:
            return decode(read(self.snapshot, secret=True), self.inspect)
        except (Failure, OSError):
            log("Local certificate could not be validated.")
            return None

    def local_evidence(self):
        return any(self.runtime.glob("generation-*")) or any(exists(path) for path in (
            self.snapshot, self.pending, self.private / "lineage.json", self.private / "pending",
            self.runtime / "active", self.legacy / "live" / IP, self.legacy / "archive" / IP,
            self.legacy / "renewal" / f"{IP}.conf",
        ))

    def load_pending(self):
        if not exists(self.pending):
            return None
        value = loads(read(self.pending, secret=True))
        require(exact(value, "base", "material") and
                (value["base"] is None or matches(VERSION_ID, value["base"])), "Invalid pending certificate state.")
        return value["base"], decode(value["material"], self.inspect)

    def save(self, path, raw):
        try:
            if read(path, secret=True) == raw:
                return
        except FileNotFoundError:
            pass
        with NamedTemporaryFile(dir=self.private, mode="w", encoding="ascii", delete=False) as out:
            temporary = Path(out.name)
            try:
                out.write(raw)
                out.flush()
                os.fsync(out.fileno())
                os.replace(temporary, path)
                fd = os.open(self.private, os.O_DIRECTORY)
                try:
                    os.fsync(fd)
                finally:
                    os.close(fd)
            finally:
                temporary.unlink(missing_ok=True)

    def stage(self, version):
        material = generate(self.private)
        self.save(self.pending, dumps({"base": version, "material": material.encode()}))
        return version, material

    def consume_approval(self, path, expected):
        try:
            require(read(path, secret=True) == expected, "Certificate approval does not match the expected action or version.")
        except FileNotFoundError:
            return False
        path.unlink()
        return True

    def active_target(self):
        try:
            target = os.readlink(self.runtime / "active")
        except FileNotFoundError:
            return None
        require(matches(r"generation-[a-z0-9_]{8}", target), "Unexpected Nginx active link.")
        trusted_dir(self.runtime / target)
        return target

    def switch(self, target):
        link = self.runtime / "active"
        if target is None:
            link.unlink(missing_ok=True)
            return
        swap = self.runtime / ("switch-" + uuid4().hex)
        try:
            swap.symlink_to(target)
            os.replace(swap, link)
        finally:
            swap.unlink(missing_ok=True)

    def reload(self):
        command([str(self.state / "configure"), "reload"], "Nginx validation or reload failed.", timeout=25)

    def activate(self, material):
        require(material.certificate.current, "Expired certificate cannot activate HTTPS.")
        if verified_https(material.certificate):
            return
        self.verify_assignment()
        self.runtime.mkdir(mode=0o700, exist_ok=True)
        trusted_dir(self.runtime)
        previous = self.active_target()
        candidate = Path(mkdtemp(dir=self.runtime, prefix="generation-"))
        try:
            for name in ("listener.conf", "redirect.inc"):
                (candidate / name).write_text(read(self.state / name), encoding="ascii")
            write_private(candidate / "fullchain.pem", material.certificate.pem)
            write_private(candidate / "privkey.pem", material.key)
            self.switch(candidate.name)
            try:
                self.reload()
                for delay in (0, 0.25, 0.5, 1, 2, 4):
                    time.sleep(delay)
                    if verified_https(material.certificate):
                        break
                else:
                    raise Failure("Loopback HTTPS health or certificate verification failed.")
            except (Failure, OSError):
                self.switch(previous)
                try:
                    self.reload()
                except Failure:
                    log("Nginx rollback reload failed. Check nginx.service immediately.")
                raise
        finally:
            if self.active_target() != candidate.name:
                shutil.rmtree(candidate)
        for directory in self.runtime.glob("generation-*"):
            if directory != candidate and matches(r"generation-[a-z0-9_]{8}", directory.name):
                trusted_dir(directory)
                shutil.rmtree(directory)
        log("Validated self-signed certificate is active and HTTPS health returned 200.")

    def disable_expired(self):
        previous = self.active_target() if self.runtime.exists() else None
        if previous is None:
            return
        try:
            command(["openssl", "x509", "-checkend", "0", "-noout", "-in",
                     str(self.runtime / previous / "fullchain.pem")], "Active certificate expired or is unreadable.")
        except Failure:
            self.switch(None)
            try:
                self.reload()
            except Failure:
                self.switch(previous)
                raise
            log("Disabled unusable HTTPS. HTTP health remains available.")

def recover(host, aws):
    local = host.local()
    try:
        remote = retry(lambda: read_remote(aws, host.inspect))
    except Failure:
        if local and local.certificate.current:
            host.activate(local)
        raise

    pending = host.load_pending()
    if pending is None and exists(host.rotation):
        require(remote.version is not None or host.local_evidence(),
                "Use initial-generation approval when both certificate stores are empty.")
        host.verify_assignment()
        require(host.consume_approval(host.rotation, f"REPLACE {remote.version or 'none'}\n"),
                "Certificate replacement approval was removed.")
        pending = host.stage(remote.version)

    if pending is None and remote.version is None and not host.local_evidence():
        host.verify_assignment()
        require(host.consume_approval(host.opt_in, "GENERATE_SELF_SIGNED_ONCE\n"),
                "Both certificate stores are empty. Initial-generation approval is required.")
        aws.initial(dumps({"initial": uuid4().hex, "ip": IP}))
        remote = Remote(INITIAL_VERSION, None)
        pending = host.stage(remote.version)

    if pending is not None:
        base, material = pending
        require(material.certificate.current, "Pending certificate expired. Owner review is required.")
        published = remote.material and material.certificate.der == remote.material.certificate.der
        require(published or base == remote.version, "Backup changed during certificate replacement. Owner review is required.")
        host.activate(material)
        if not published:
            host.verify_assignment()
            aws.publish(material.encode(), base, material.certificate)
        host.save(host.snapshot, material.encode())
        host.pending.unlink()
        log("Approved certificate is active and its backup was verified.")
        return

    if remote.material and remote.material.certificate.current:
        if local and local.certificate.current and local.certificate.der != remote.material.certificate.der:
            host.activate(local)
            raise Failure("Local and backup certificates differ. Owner reconciliation or replacement approval is required.")
        host.activate(remote.material)
        host.save(host.snapshot, remote.material.encode())
        log("Self-signed certificate and backup are current.")
        if remote.material.certificate.end - datetime.now(timezone.utc) <= timedelta(days=30):
            log("Certificate expires within 30 days. Owner approval is required to rotate it.")
        return

    if local and local.certificate.current:
        host.activate(local)
        if remote.version is None:
            host.verify_assignment()
            aws.publish(local.encode(), None, local.certificate)
            log("Existing local certificate backed up.")
            return

    require(not remote.invalid, "Recovery backup is invalid or from the former HTTPS workflow. Owner replacement approval is required.")
    raise Failure("No current certificate and backup pair. Owner review and explicit replacement approval are required.")


def main(args):
    require(not args, "Usage: run")
    for path in (BASE, BASE / "private", SECRET_TMP):
        trusted_dir(path)
        require(stat.S_IMODE(path.stat().st_mode) == 0o700, "HTTPS state directories must have mode 0700.")
    aws = Aws()
    host = Host(assignment=lambda: check_assignment(aws))
    host.disable_expired()
    retry(host.verify_assignment)
    recover(host, aws)


if __name__ == "__main__":
    try:
        main(sys.argv[1:])
    except Failure as error:
        log(str(error))
        sys.exit(1)
    except Exception as error:
        log(f"Recovery stopped ({type(error).__name__}). Check root-owned state, disk and installed dependencies.")
        sys.exit(1)
