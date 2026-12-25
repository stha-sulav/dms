"""Load the current DMS server certificate before Beanstalk configures Nginx."""

import json
import os
from pathlib import Path
import re
import shutil
import stat
import subprocess
import sys
from tempfile import TemporaryDirectory


HOSTNAME = "dms-app.us-east-1.elasticbeanstalk.com"
SECRET_NAME = "dms/https/elastic-beanstalk"
REGION = "us-east-1"
DESTINATION = Path("/etc/dms-standard-https")
PATH = "/usr/sbin:/usr/bin:/sbin:/bin:/usr/local/bin"


def run(command, message, *, data=None, env=None, timeout=15):
    try:
        return subprocess.run(command, input=data, stdout=subprocess.PIPE,
                              stderr=subprocess.DEVNULL, check=True, env=env,
                              timeout=timeout).stdout
    except (OSError, subprocess.SubprocessError):
        raise ValueError(message) from None


def download_secret():
    # Isolate the CLI invocation from the application's environment and use the instance profile.
    aws = shutil.which("aws", path=PATH)
    if not aws:
        raise ValueError("AWS CLI was not found on the platform.")
    return run(
        [aws, "secretsmanager", "get-secret-value", "--region", REGION,
         "--secret-id", SECRET_NAME, "--version-stage", "AWSCURRENT", "--query", "SecretString",
         "--output", "json", "--no-cli-pager", "--cli-connect-timeout", "5", "--cli-read-timeout", "10"],
        "Could not read AWSCURRENT. Check instance-role access and Secrets Manager connectivity.",
        env={"PATH": PATH, "AWS_CONFIG_FILE": "/dev/null", "AWS_SHARED_CREDENTIALS_FILE": "/dev/null",
             "AWS_MAX_ATTEMPTS": "3", "LANG": "C"}, timeout=45,
    )


def decode_secret(raw):
    try:
        values = json.loads(json.loads(raw))
    except (TypeError, ValueError):
        raise ValueError("Expected a JSON SecretString.") from None
    if (not isinstance(values, dict)
            or set(values) != {"schemaVersion", "hostname", "certificatePem", "privateKeyPem"}
            or type(values["schemaVersion"]) is not int or values["schemaVersion"] != 1
            or values["hostname"] != HOSTNAME):
        raise ValueError("Unexpected TLS secret schema or hostname.")
    certificate = pem(values["certificatePem"], "CERTIFICATE")
    key = pem(values["privateKeyPem"], "PRIVATE KEY")
    return certificate, key


def pem(value, label):
    if not isinstance(value, str):
        raise ValueError("Expected a PEM string.")
    value = value.replace("\r\n", "\n")
    if not re.fullmatch(rf"-----BEGIN {label}-----\n(?:[A-Za-z0-9+/=]+\n)+-----END {label}-----\n?", value):
        raise ValueError(f"Expected exactly one {label} PEM block.")
    return (value.rstrip("\n") + "\n").encode("ascii")


def install(raw, destination):
    certificate, key = decode_secret(raw)
    error = "Server certificate or private key failed OpenSSL validation."
    x509 = ["openssl", "x509", "-noout"]
    san = run([*x509, "-ext", "subjectAltName"], error, data=certificate).splitlines()
    if len(san) != 2 or san[1].strip() != f"DNS:{HOSTNAME}".encode("ascii"):
        raise ValueError("Server certificate SAN differs from the DMS DNS name.")
    constraints = run([*x509, "-ext", "basicConstraints"], error, data=certificate).splitlines()
    eku = run([*x509, "-ext", "extendedKeyUsage"], error, data=certificate).splitlines()
    usage = run([*x509, "-ext", "keyUsage"], error, data=certificate).splitlines()
    if (len(constraints) != 2 or constraints[1].strip() != b"CA:FALSE"
            or len(eku) != 2 or eku[1].strip() != b"TLS Web Server Authentication"
            or len(usage) != 2 or usage[1].strip() != b"Digital Signature, Key Encipherment"):
        raise ValueError("Expected a leaf certificate restricted to TLS server authentication.")
    cert_public = run([*x509, "-pubkey"], error, data=certificate)
    key_public = run(["openssl", "pkey", "-pubout", "-passin", "pass:"], error, data=key)
    if cert_public != key_public:
        raise ValueError("Server certificate and private key do not match.")

    active = destination / "server.pem"
    material = certificate + key
    # Validate the staged file before publishing one atomic update to both Nginx directives.
    with TemporaryDirectory(dir=destination, prefix=".server-") as temporary:
        staged = Path(temporary) / "server.pem"
        with os.fdopen(os.open(staged, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600), "wb") as stream:
            stream.write(material)
        run(["openssl", "verify", "-partial_chain", "-trusted", staged,
             "-purpose", "sslserver", "-auth_level", "2", "-verify_hostname", HOSTNAME,
             staged], error)
        if active.exists() and not active.is_symlink() and active.read_bytes() == material:
            if stat.S_IMODE(active.stat().st_mode) == 0o600:
                return
        os.replace(staged, active)


def main():
    os.umask(0o077)
    os.environ["PATH"] = PATH
    os.environ["LC_ALL"] = "C"
    try:
        port = run(["/opt/elasticbeanstalk/bin/get-config", "environment", "-k", "PORT"],
                   "Could not confirm the Beanstalk upstream PORT.")
        if port.strip() != b"8080":
            raise ValueError("The standard HTTPS bundle requires the effective Beanstalk PORT to be 8080.")
        raw = download_secret()
        DESTINATION.mkdir(mode=0o700, exist_ok=True)
        info = DESTINATION.lstat()
        if not stat.S_ISDIR(info.st_mode) or info.st_uid != 0 or stat.S_IMODE(info.st_mode) != 0o700:
            raise ValueError("TLS destination must be a root-owned 0700 directory.")
        install(raw, DESTINATION)
    except ValueError as error:
        print(f"DMS HTTPS: {error}", file=sys.stderr)
        return 1
    except OSError:
        print("DMS HTTPS: could not safely install server material.", file=sys.stderr)
        return 1
    print("DMS HTTPS: server material validated and ready for Nginx.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
