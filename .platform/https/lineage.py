"""Encode and validate the single DMS self-signed certificate."""

import json
import os
import re
import ssl
import stat
import subprocess
from dataclasses import dataclass
from datetime import datetime, timezone
from pathlib import Path
from tempfile import TemporaryDirectory

IP = "32.194.100.19"
LIMIT = 65_536
FORMAT = "dms-self-signed-v1"
CERT = r"-----BEGIN CERTIFICATE-----\n(?:[A-Za-z0-9+/=]+\n)+-----END CERTIFICATE-----\n"
KEY = r"-----BEGIN ((?:RSA )?)PRIVATE KEY-----\n(?:[A-Za-z0-9+/=]+\n)+-----END \1PRIVATE KEY-----\n"


class Failure(Exception):
    """A message already safe to report to the operator."""


def require(value, message):
    if not value:
        raise Failure(message)


def matches(pattern, value):
    return isinstance(value, str) and re.fullmatch(pattern, value) is not None


def exact(value, *keys):
    return type(value) is dict and value.keys() == set(keys)


def dumps(value):
    return json.dumps(value, sort_keys=True, separators=(",", ":"), ensure_ascii=True)


def loads(raw):
    def unique(pairs):
        obj = dict(pairs)
        require(len(obj) == len(pairs), "Duplicate JSON fields.")
        return obj

    try:
        require(type(raw) is str and len(raw.encode("utf-8")) <= LIMIT, "Backup exceeds 65,536 bytes or is not text.")
        return json.loads(raw, object_pairs_hook=unique)
    except (ValueError, RecursionError):
        raise Failure("Invalid backup JSON.") from None


def trusted_dir(path):
    entry = path.lstat()
    require(stat.S_ISDIR(entry.st_mode) and entry.st_uid == 0 and not entry.st_mode & 0o022,
            "Expected a root-owned directory with restricted writes.")


def read(path, secret=False):
    # O_NOFOLLOW and O_NONBLOCK also prevent unsafe reads if a path names a link or FIFO.
    with os.fdopen(os.open(path, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK), "rb") as stream:
        entry = os.fstat(stream.fileno())
        require(stat.S_ISREG(entry.st_mode) and entry.st_uid == 0 and entry.st_nlink == 1
                and not entry.st_mode & (0o177 if secret else 0o133),
                "Expected a root-owned regular file with restricted permissions.")
        raw = stream.read(LIMIT + 1)
    require(len(raw) <= LIMIT, "Certificate file exceeds 65,536 bytes.")
    try:
        return raw.decode("utf-8")
    except UnicodeError:
        raise Failure("Invalid certificate file encoding.") from None


def command(args, message, timeout=15):
    try:
        result = subprocess.run(args, stdin=subprocess.DEVNULL, capture_output=True, timeout=timeout, check=False)
    except (OSError, subprocess.TimeoutExpired):
        raise Failure(message) from None
    require(result.returncode == 0, message)
    return result.stdout


@dataclass(frozen=True)
class Certificate:
    pem: str
    der: bytes
    start: datetime
    end: datetime

    @property
    def current(self):
        return self.start <= datetime.now(timezone.utc) < self.end


@dataclass(frozen=True)
class Material:
    certificate: Certificate
    key: str

    def encode(self):
        return dumps({"format": FORMAT, "ip": IP, "cert": self.certificate.pem, "privkey": self.key})


def write_private(path, value):
    fd = os.open(path, os.O_CREAT | os.O_EXCL | os.O_WRONLY, 0o600)
    with os.fdopen(fd, "w", encoding="ascii", newline="\n") as stream:
        stream.write(value)


def inspect_certificate(pem, key, scratch):
    require(matches(CERT, pem) and matches(KEY, key), "Invalid certificate or private-key format.")
    with TemporaryDirectory(dir=scratch) as directory:
        root = Path(directory)
        cert_path, key_path = root / "cert.pem", root / "key.pem"
        write_private(cert_path, pem)
        write_private(key_path, key)
        output = command(["openssl", "x509", "-in", str(cert_path), "-noout", "-dates",
                          "-subject", "-issuer", "-nameopt", "RFC2253", "-text"],
                         "Could not parse the certificate.").decode("ascii", errors="replace")
        subject = re.search(r"(?m)^subject=(.*)$", output)
        issuer = re.search(r"(?m)^issuer=(.*)$", output)
        require(subject and issuer and subject[1] == issuer[1], "Certificate is not self-issued.")
        require(re.search(r"(?m)^[ \t]+Signature Algorithm: sha256WithRSAEncryption[ \t]*$", output),
                "Certificate must use an RSA SHA-256 signature.")
        dates = re.findall(r"(?m)^not(?:Before|After)=(.+)$", output)
        require(len(dates) == 2, "Certificate validity dates are missing.")
        try:
            start, end = (datetime.strptime(value, "%b %d %H:%M:%S %Y GMT").replace(tzinfo=timezone.utc)
                          for value in dates)
        except ValueError:
            raise Failure("Invalid certificate validity dates.") from None
        now = datetime.now(timezone.utc)
        require(start <= now and end > start, "Certificate validity dates are unusable.")
        verify = ["openssl", "verify", "-trusted", str(cert_path), "-check_ss_sig",
                  "-auth_level", "2", "-purpose", "sslserver", "-verify_ip", IP]
        if end <= now:
            verify += ["-attime", str(int(end.timestamp()) - 1)]
        command([*verify, str(cert_path)], "Certificate failed self-signature, IP SAN or TLS validation.")
        public = command(["openssl", "x509", "-in", str(cert_path), "-noout", "-pubkey"],
                         "Certificate public key is unreadable.")
        key_public = command(["openssl", "pkey", "-in", str(key_path), "-passin", "pass:", "-pubout"],
                             "Private key is unreadable.")
        require(public == key_public, "Certificate and private key do not match.")
        return Material(Certificate(pem, ssl.PEM_cert_to_DER_cert(pem), start, end), key)


def decode(raw, inspect):
    value = loads(raw)
    require(exact(value, "format", "ip", "cert", "privkey") and value["format"] == FORMAT
            and value["ip"] == IP, "The backup is not a DMS self-signed certificate.")
    return inspect(value["cert"], value["privkey"])


def generate(scratch):
    with TemporaryDirectory(dir=scratch) as directory:
        root = Path(directory)
        cert, key = root / "cert.pem", root / "key.pem"
        command(["openssl", "req", "-x509", "-newkey", "rsa:2048", "-sha256", "-noenc",
                 "-days", "365", "-subj", f"/CN={IP}", "-addext", f"subjectAltName=IP:{IP}",
                 "-addext", "basicConstraints=critical,CA:FALSE",
                 "-addext", "keyUsage=critical,digitalSignature,keyEncipherment",
                 "-addext", "extendedKeyUsage=serverAuth", "-out", str(cert), "-keyout", str(key)],
                "OpenSSL could not generate the self-signed certificate.", timeout=30)
        return inspect_certificate(cert.read_text(encoding="ascii"), key.read_text(encoding="ascii"), scratch)
