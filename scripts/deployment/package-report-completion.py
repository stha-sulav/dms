"""Package the three completion-event Lambdas from verified Linux release inputs."""

import argparse
from copy import copy
from hashlib import file_digest
from pathlib import Path
import shutil
import subprocess
import sys
from tempfile import TemporaryDirectory
from zipfile import ZIP_DEFLATED, ZipFile


ROOT = Path(__file__).resolve().parents[2]
ARTIFACTS = ROOT / "artifacts" / "aws"
EXPORT_BASELINE = ARTIFACTS / "task2-report-cognito-subject-fix"
IMAGE = (
    "public.ecr.aws/lambda/nodejs:26@sha256:"
    "2d58cedb1f7e8006e034aafb31cc9321dedd3ebf8d9d35d47b0ace7a236a9136"
)
BASELINES = {
    "dms-report-export": (
        EXPORT_BASELINE,
        "4e417943ba50e45a64e6db10aa0e6e35b5379998384119adec1043d10ad0c6d9",
    ),
    "dms-notification-handler": (
        ARTIFACTS / "task2-notification-reconcile",
        "a3a7b7c1a1b9462f86cc9c04e4de62f2102d898d1ea07076b4663b7bbd17708e",
    ),
    "dms-notification-publisher": (
        ARTIFACTS / "task2-report-email-self-service",
        "68aadc805d040f03ee1e9dd6ff4d9b8fa904c65238dd08d2d6cf18f59cac9599",
    ),
}
SMOKE = """
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
assert.equal(process.version, 'v26.15.1');
assert.equal(process.platform, 'linux');
assert.equal(process.arch, 'x64');
for (const name of ['dms-report-export', 'dms-notification-handler', 'dms-notification-publisher']) {
  const root = `file:///packages/${name}`;
  const { handler } = await import(`${root}/index.mjs`);
  assert.equal(typeof handler, 'function');
  const require = createRequire(`${root}/${name}/index.mjs`);
  const pkg = JSON.parse(await readFile(new URL(`${root}/package.json`), 'utf8'));
  for (const dependency of Object.keys(pkg.dependencies ?? {})) require.resolve(dependency);
  if (name === 'dms-notification-publisher') {
    for (const dependency of ['@aws-sdk/client-cognito-identity-provider', '@aws-sdk/client-lambda', 'aws-jwt-verify/error']) require.resolve(dependency);
  } else {
    assert.equal(require('pg/package.json').version, '8.23.1');
  }
  console.log(`PASS ${name} offline handler import and dependency resolution`);
}
"""


def digest(path):
    with path.open("rb") as stream:
        return file_digest(stream, "sha256").hexdigest()


def package(name, baseline, expected_digest, work):
    source = baseline / f"{name}.zip"
    if digest(source) != expected_digest:
        raise ValueError(f"Unexpected rollback archive digest: {source}")
    candidate = work / source.name
    entry = f"{name}/index.mjs"
    changes = {
        "index.mjs": f'export {{ handler }} from "./{entry}";\n'.encode(),
        entry: (ROOT / "aws" / entry).read_bytes().replace(b"\r\n", b"\n"),
        "report-completion-event.mjs": (
            ROOT / "aws" / "report-completion-event.mjs"
        ).read_bytes().replace(b"\r\n", b"\n"),
    }
    with ZipFile(source) as previous, ZipFile(candidate, "x", ZIP_DEFLATED) as updated:
        for info in previous.infolist():
            if info.filename not in changes:
                updated.writestr(copy(info), previous.read(info))
        for path, content in changes.items():
            updated.writestr(path, content)
    with ZipFile(source) as previous, ZipFile(candidate) as updated:
        for path in ("package.json", "package-lock.json"):
            if updated.read(path) != previous.read(path):
                raise ValueError(f"Changed dependency input: {name}/{path}")
        if updated.testzip() is not None:
            raise ValueError(f"Corrupt candidate archive: {candidate}")
        updated.extractall(('\\\\?\\' + str(work / "extracted" / name)) if sys.platform == "win32" else work / "extracted" / name)
    return candidate


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--output-dir", type=Path, default=ARTIFACTS / "task2-report-completion")
    args = parser.parse_args()
    output = args.output_dir.resolve()
    if output.parent != ARTIFACTS or output.exists():
        parser.error("Choose a new output directory directly under artifacts/aws")
    docker = shutil.which("docker")
    if not docker:
        parser.exit(1, "Docker is required for offline Linux/amd64 package verification.\n")
    engine = [docker]
    if sys.platform == "win32":
        engine += ["--host", "npipe:////./pipe/dockerDesktopLinuxEngine"]
    subprocess.run(engine + ["image", "inspect", IMAGE], check=True, stdout=subprocess.DEVNULL)
    layer = EXPORT_BASELINE / "layer" / "nodejs"
    if not (layer / "node_modules" / "pg" / "package.json").is_file():
        raise ValueError("The retained PostgreSQL layer is missing")
    with TemporaryDirectory(dir=('\\\\?\\' + ARTIFACTS.anchor if sys.platform == "win32" else ARTIFACTS), prefix="rc-") as temporary:
        work = Path(temporary.removeprefix('\\\\?\\'))
        zips = [package(name, *baseline, work) for name, baseline in BASELINES.items()]
        subprocess.run(engine + [
            "run", "--rm", "--pull=never", "--platform", "linux/amd64", "--network", "none",
            "--entrypoint", "/var/lang/bin/node",
            "--mount", f"type=bind,src={work / 'extracted'},dst=/packages,readonly",
            "--mount", f"type=bind,src={layer},dst=/opt/nodejs,readonly",
            "--env", "NODE_PATH=/opt/nodejs/node26/node_modules:/opt/nodejs/node_modules",
            IMAGE, "--input-type=module", "--eval", SMOKE,
        ], check=True)
        output.mkdir()
        for candidate in zips:
            final = output / candidate.name
            shutil.move(candidate, final)
            print(f"{digest(final)}  {final}")


if __name__ == "__main__":
    main()
