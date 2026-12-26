"""Stage retained public build inputs and verify the simple report release ZIP."""

import argparse
from hashlib import sha256
import json
from pathlib import Path
import re
import shutil
import stat
from zipfile import ZipFile


ROOT = Path(__file__).resolve().parents[2]
BASELINE = ROOT / "artifacts/aws/standard-https-release/dms-app.zip"
BASELINE_SHA256 = "0b57aac4de543a84fa69781b7c73ba010b9b9ca5e5f6747387488748904b7b3e"
CA = "certificates/us-east-1-bundle.pem"
FONT_URL = re.compile(r"http://127\.0\.0\.1:5817/([a-f0-9]{64}\.woff2)")
RUNTIME_FILES = {
    "server.js", "package.json", "Procfile", ".next/BUILD_ID",
    "public/hero-patient.jpg", CA, "node_modules/next/package.json",
    "node_modules/pg/package.json", "node_modules/sharp/package.json",
    "node_modules/@img/sharp-linux-x64/package.json",
    "node_modules/@img/sharp-libvips-linux-x64/package.json",
}


def plain_workspace_path(path):
    path = path.absolute()
    if not path.is_relative_to(ROOT) or ".." in path.parts:
        raise ValueError("Use inputs and output paths inside the workspace.")
    for part in (path, *path.parents):
        if part == ROOT:
            break
        if part.is_symlink() or getattr(part, "is_junction", lambda: False)():
            raise ValueError(f"Linked release path: {part}")
    return path


def digest(path):
    with path.open("rb") as stream:
        return sha256(stream.read()).hexdigest()


def prepare(context, fonts, npm_cache):
    context = plain_workspace_path(context)
    fonts = plain_workspace_path(fonts)
    css_file = plain_workspace_path(fonts / "google-fonts.cjs")
    content = css_file.read_text(encoding="utf-8").strip()
    match = re.fullmatch(r"module\.exports = (\{.*\});", content)
    if not match:
        raise ValueError("Invalid retained font stylesheets.")
    styles = json.loads(match[1])
    if len(styles) != 3 or any(not isinstance(css, str) for css in styles.values()):
        raise ValueError("Expected all three retained font stylesheets.")
    font_files = set()
    for css in styles.values():
        urls = re.findall(r"url\(([^)]+)\)", css)
        if not urls or any(not FONT_URL.fullmatch(url) for url in urls):
            raise ValueError("Unexpected retained font URL.")
        font_files.update(FONT_URL.findall(css))

    output = context / "report-release-inputs"
    output.mkdir()
    (output / "fonts").mkdir()
    with ZipFile(BASELINE) as baseline:
        approved_fonts = {
            sha256(baseline.read(name)).digest()
            for name in baseline.namelist()
            if name.startswith(".next/static/") and name.endswith(".woff2")
        }
        (output / Path(CA).name).write_bytes(baseline.read(CA))
    for name in sorted(font_files):
        asset = plain_workspace_path(fonts / "fonts" / name).read_bytes()
        if sha256(asset).digest() not in approved_fonts:
            raise ValueError(f"Retained font differs from the approved HTTPS bundle: {name}")
        (output / "fonts" / name).write_bytes(asset)
    (output / "google-fonts.cjs").write_text(
        f"module.exports = {json.dumps(styles)};\n", encoding="utf-8", newline="\n",
    )
    if npm_cache:
        cache = plain_workspace_path(npm_cache / "_cacache")
        if not (cache / "content-v2").is_dir():
            raise ValueError("Expected an existing npm cache with _cacache/content-v2.")
        destination = context / "report-release-npm-cache/_cacache"
        destination.mkdir(parents=True)
        for name in ("content-v2", "index-v5"):
            tree = plain_workspace_path(cache / name)
            if tree.is_dir():
                for path in tree.rglob("*"):
                    plain_workspace_path(path)
                    if not path.is_dir() and not path.is_file():
                        raise ValueError(f"Invalid npm cache member: {path}")
                shutil.copytree(tree, destination / name)
    print(f"PASS staged {len(font_files)} retained fonts and the approved public RDS CA")


def verify(candidate):
    candidate = plain_workspace_path(candidate)
    size = candidate.stat().st_size
    checksum = digest(candidate)
    sidecar = candidate.with_suffix(".zip.sha256").read_text(encoding="ascii")
    if sidecar != f"{checksum}  dms-app.zip\n" or size > 500_000_000:
        raise ValueError("Application ZIP failed the size or checksum gate.")
    with ZipFile(BASELINE) as baseline, ZipFile(candidate) as release:
        members = release.namelist()
        names = set(members)
        if len(names) != len(members) or release.testzip() is not None or not RUNTIME_FILES <= names:
            raise ValueError("Application ZIP failed the integrity or runtime file gate.")
        config = {
            name for name in baseline.namelist()
            if name.startswith((".platform/", ".ebextensions/")) and not name.endswith("/")
        }
        packaged_config = {
            name for name in names
            if name.startswith((".platform/", ".ebextensions/")) and not name.endswith("/")
        }
        if config != packaged_config:
            raise ValueError("Unexpected platform configuration in the application ZIP.")
        for name in config | {"Procfile", CA}:
            if release.read(name) != baseline.read(name):
                raise ValueError(f"Approved baseline file changed: {name}")
            if name.endswith(".sh") and not (
                stat.S_IMODE(release.getinfo(name).external_attr >> 16) & stat.S_IXUSR
            ):
                raise ValueError(f"HTTPS hook is not executable: {name}")
        if release.read("Procfile") != b"web: node server.js\n":
            raise ValueError("The application must use native Beanstalk process management.")
        if b"/etc/dms-aws-isolation/" in release.read("server.js"):
            raise ValueError("Obsolete protected application launcher reference.")
        header = b"x-dms-cognito-access-token"
        server_code = sorted(name for name in names if name.startswith(".next/server/") and name.endswith(".js"))
        client_code = sorted(name for name in names if name.startswith(".next/static/") and name.endswith(".js"))
        expected = {header, b"/report-reads/list", b"/report-reads/download"}
        for name in server_code:
            code = release.read(name)
            expected = {marker for marker in expected if marker not in code}
            if not expected:
                break
        if not client_code or expected:
            raise ValueError("Report-read server code or client assets are missing.")
        if any(header in release.read(name) for name in client_code):
            raise ValueError("Report token forwarding code appeared in a browser bundle.")
    print("PASS simple Beanstalk ZIP matches the approved platform and HTTPS baseline")
    print(f"dms-app.zip {size} bytes SHA-256 {checksum}")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    commands = parser.add_subparsers(dest="command", required=True)
    stage = commands.add_parser("prepare")
    stage.add_argument("context", type=Path)
    stage.add_argument("fonts", type=Path)
    stage.add_argument("--npm-cache", type=Path)
    check = commands.add_parser("verify")
    check.add_argument("candidate", type=Path)
    args = parser.parse_args()
    if digest(plain_workspace_path(BASELINE)) != BASELINE_SHA256:
        raise ValueError("Verified simple HTTPS baseline ZIP digest differs.")
    if args.command == "prepare":
        prepare(args.context, args.fonts, args.npm_cache)
    else:
        verify(args.candidate)


if __name__ == "__main__":
    main()
