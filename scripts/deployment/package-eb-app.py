"""Package a standard EB release offline from a verified protected Linux app ZIP."""

import argparse
import io
from pathlib import Path
import re
import runpy
import stat
from tempfile import mkdtemp
from zipfile import ZIP_DEFLATED, ZipFile, ZipInfo


SOURCE = Path(__file__).with_name("package-eb-host.py")
HOST = runpy.run_path(str(SOURCE))
ROOT = HOST["ROOT"]
ZIP_NAME = "dms-app.zip"
MAX_ZIP_BYTES = 500_000_000
TLS_OVERLAYS = (
    ".platform/hooks/prebuild/10-dms-install-tls.sh",
    ".platform/confighooks/prebuild/10-dms-install-tls.sh",
    ".platform/nginx/conf.d/10-dms-tls.conf",
    ".platform/nginx/conf.d/elasticbeanstalk/10-dms-http.conf",
    ".platform/standard-https/install.py",
)
PRIVATE_PEM = re.compile(rb"-----BEGIN (?:[A-Z]+ )*PRIVATE KEY-----\r?\n[A-Za-z0-9+/]{40}")
RUNTIME_FILES = {
    "server.js", "package.json", ".next/BUILD_ID", "public/hero-patient.jpg",
    "certificates/us-east-1-bundle.pem", "node_modules/next/package.json",
    "node_modules/@img/sharp-linux-x64/package.json",
    "node_modules/@img/sharp-libvips-linux-x64/package.json",
}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--app", type=Path, required=True)
    parser.add_argument("--sha256", required=True, help="Independently recorded protected ZIP digest")
    args = parser.parse_args()
    app = args.app.absolute()
    if ".." in app.parts:
        raise ValueError("Use a workspace path without parent traversal.")
    if HOST["verify_app"](app) != args.sha256:
        raise ValueError("Protected ZIP does not match the expected digest.")
    original = HOST["protected_input"](app)
    digest = HOST["digest"]
    if digest(original) != args.sha256:
        raise ValueError("Protected ZIP changed during verification.")

    read = HOST["protected_input"]
    proxy = ".platform/nginx/conf.d/dms-proxy-buffers.conf"
    overlays = {
        "Procfile": read(ROOT / "Procfile"),
        ".ebextensions/dms-runtime.config": read(ROOT / ".ebextensions/dms-runtime.config"),
        proxy: read(ROOT / proxy),
        **{name: read(ROOT / "scripts/deployment/standard-https" / name) for name in TLS_OVERLAYS},
    }
    overlays = {name: content.replace(b"\r\n", b"\n") for name, content in overlays.items()}
    if overlays["Procfile"] != b"web: node server.js\n":
        raise ValueError("Unexpected standard Procfile command.")

    result = io.BytesIO()
    with ZipFile(io.BytesIO(original)) as source, ZipFile(result, "w", ZIP_DEFLATED) as release:
        names = set(source.namelist())
        if (not RUNTIME_FILES <= names
                or not any(name.startswith(".next/static/") and name.endswith(".woff2") for name in names)):
            raise ValueError("Protected ZIP is missing standalone runtime files or static assets.")
        expected = {}
        for member in source.infolist():
            if member.filename != "Procfile":
                expected[member.filename] = (member.CRC, member.file_size, member.external_attr)
                content = source.read(member)
                if Path(member.filename).name.lower() == "secret-payload.json" or PRIVATE_PEM.search(content):
                    raise ValueError("Private TLS material found in the input application ZIP.")
                release.writestr(member, content)
        for name, content in overlays.items():
            if PRIVATE_PEM.search(content):
                raise ValueError("Private TLS material found in a release overlay.")
            entry = ZipInfo(name)
            entry.create_system = 3
            mode = 0o755 if name.endswith(".sh") else 0o644
            entry.external_attr = (stat.S_IFREG | mode) << 16
            release.writestr(entry, content, ZIP_DEFLATED)

    with ZipFile(result) as release:
        unchanged = {m.filename: (m.CRC, m.file_size, m.external_attr)
                     for m in release.infolist() if m.filename not in overlays}
        if (release.testzip() is not None or unchanged != expected
                or len(release.infolist()) != len(expected) + len(overlays)
                or any(release.read(name) != content for name, content in overlays.items())):
            raise ValueError("Standard ZIP failed configuration or unchanged payload verification.")

    data = result.getvalue()
    if len(data) > MAX_ZIP_BYTES:
        raise ValueError("Standard ZIP exceeds the Elastic Beanstalk size limit.")
    # The existing input validator has verified this in-workspace directory chain.
    destination = Path(mkdtemp(prefix="dms-standard-", dir=app.parent))
    output = destination / ZIP_NAME
    output.write_bytes(data)
    checksum = digest(data)
    output.with_suffix(".zip.sha256").write_bytes(f"{checksum}  {ZIP_NAME}\n".encode("ascii"))
    print(f"{output}\nSHA-256 {checksum}")


if __name__ == "__main__":
    main()
