"""Generate DMS demo TLS material using a dedicated, encrypted offline CA."""

import argparse
import json
import os
from pathlib import Path
import runpy
import secrets
import subprocess
import sys
from tempfile import TemporaryDirectory


INSTALLER = Path(__file__).with_name("standard-https") / ".platform/standard-https/install.py"
TLS = runpy.run_path(str(INSTALLER))
HOSTNAME = TLS["HOSTNAME"]
CA_DAYS = 1825
SERVER_DAYS = 180
LEAF_EXTENSIONS = f"""basicConstraints = critical, CA:FALSE
keyUsage = critical, digitalSignature, keyEncipherment
extendedKeyUsage = serverAuth
subjectAltName = DNS:{HOSTNAME}
subjectKeyIdentifier = hash
authorityKeyIdentifier = keyid:always
"""


def openssl(*args, interactive=False):
    subprocess.run(["openssl", *args], check=True, stdout=subprocess.DEVNULL,
                   stderr=None if interactive else subprocess.DEVNULL)


def create_ca(directory):
    with TemporaryDirectory(dir=directory.parent, prefix=".dms-ca-") as temporary:
        stage = Path(temporary) / "ca"
        stage.mkdir(mode=0o700)
        openssl("req", "-x509", "-newkey", "rsa:3072", "-sha256", "-days", str(CA_DAYS),
                "-subj", "/CN=DMS Elastic Beanstalk Demo Root CA",
                "-addext", "basicConstraints=critical,CA:TRUE,pathlen:0",
                "-addext", "keyUsage=critical,keyCertSign,cRLSign",
                "-addext", "subjectKeyIdentifier=hash",
                "-keyout", stage / "ca-key.pem", "-out", stage / "ca.pem", interactive=True)
        stage.rename(directory)


def verify_server(directory, ca):
    payload = (directory / "secret-payload.json").read_text(encoding="utf-8")
    certificate, _ = TLS["decode_secret"](json.dumps(payload))
    public = directory / "server.pem"
    if public.read_text(encoding="ascii").encode("ascii") != certificate:
        raise ValueError("Server certificate differs from the upload payload.")
    openssl("verify", "-x509_strict", "-CAfile", ca / "ca.pem", "-purpose", "sslserver", "-auth_level", "2",
            "-verify_hostname", HOSTNAME, public)
    with TemporaryDirectory(dir=directory.parent, prefix=".dms-tls-check-") as temporary:
        TLS["install"](json.dumps(payload), Path(temporary))


def create_server(directory, ca):
    openssl("x509", "-checkend", str(SERVER_DAYS * 86400), "-noout", "-in", ca / "ca.pem")
    with TemporaryDirectory(dir=directory.parent, prefix=".dms-server-") as temporary:
        work = Path(temporary)
        stage = work / "server"
        stage.mkdir(mode=0o700)
        extensions, request, key = (work / name for name in ("extensions.cnf", "server.csr", "server-key.pem"))
        extensions.write_text(LEAF_EXTENSIONS, encoding="ascii")
        public = stage / "server.pem"
        openssl("req", "-new", "-newkey", "rsa:2048", "-noenc", "-sha256", "-subj", f"/CN={HOSTNAME}",
                "-keyout", key, "-out", request)
        openssl("x509", "-req", "-sha256", "-days", str(SERVER_DAYS), "-extfile", extensions,
                "-CA", ca / "ca.pem", "-CAkey", ca / "ca-key.pem", "-set_serial", f"0x{secrets.token_hex(16)}",
                "-in", request, "-out", public, interactive=True)
        payload = {"schemaVersion": 1, "hostname": HOSTNAME,
                   "certificatePem": public.read_text(encoding="ascii"),
                   "privateKeyPem": key.read_text(encoding="ascii")}
        (stage / "secret-payload.json").write_text(json.dumps(payload) + "\n", encoding="ascii")
        verify_server(stage, ca)
        stage.rename(directory)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--ca-dir", type=Path, required=True)
    parser.add_argument("--server-dir", type=Path, required=True)
    parser.add_argument("--initialize-ca", action="store_true", help="Explicitly allow initial creation of a CA")
    args = parser.parse_args()
    os.umask(0o077)
    ca, server = args.ca_dir.resolve(), args.server_dir.resolve()
    try:
        project = Path(__file__).resolve().parents[2]
        if any(project == path or project in path.parents for path in (ca, server)):
            raise ValueError("Use private output directories outside the project checkout.")
        if ca == server or ca in server.parents or server in ca.parents:
            raise ValueError("Use separate CA and server directories.")
        if not ca.exists():
            if server.exists() or not args.initialize_ca:
                raise ValueError("CA is missing. Restore it or use --initialize-ca for a new setup.")
            create_ca(ca)
        if not (ca / "ca-key.pem").is_file() or not (ca / "ca.pem").is_file():
            raise ValueError("CA directory is incomplete. Restore it from backup.")
        if server.exists():
            verify_server(server, ca)
            print("Existing CA and server certificate validated. Use a new server directory for renewal.")
        else:
            create_server(server, ca)
            print("Server certificate generated and validated. Upload only secret-payload.json.")
    except ValueError as error:
        print(f"DMS HTTPS: {error}", file=sys.stderr)
        return 1
    except (OSError, subprocess.SubprocessError):
        print("DMS HTTPS: file or OpenSSL operation failed. Check the directories, CA validity and passphrase.",
              file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
