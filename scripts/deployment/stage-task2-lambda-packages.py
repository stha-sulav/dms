"""Stage the verified Task 2 source ZIPs and exact candidate dependency inputs."""

import argparse
import hashlib
import json
from pathlib import Path
from uuid import uuid4
from zipfile import ZipFile


ROOT = Path(__file__).resolve().parents[2]
ARTIFACTS = ROOT / "artifacts" / "aws"
REVIEW = ARTIFACTS / "task2-lambda-sources-tnij8o5i"
NEW_FUNCTIONS = {"dms-report-read", "dms-photo-operations"}
REPORT_PROCESSORS = {"dms-report-request", "dms-report-export", "dms-report-failure"}
REPORT_FILES = {
    "dms-report-request": [
        "report-job.mjs", "report-ownership.mjs",
        "dms-report-request/patient-authorization.mjs",
    ],
    "dms-report-export": ["report-job.mjs", "report-ownership.mjs", "report-postgres.mjs"],
    "dms-report-failure": ["report-job.mjs"],
}
FUNCTIONS = NEW_FUNCTIONS | {
    "dms-notification-handler", "dms-notification-publisher", "dms-photo-resize",
    "dms-report-export", "dms-report-failure", "dms-report-request",
}
RUNTIME = "nodejs26.x"
IMAGE = (
    "public.ecr.aws/lambda/nodejs:26@sha256:"
    "2d58cedb1f7e8006e034aafb31cc9321dedd3ebf8d9d35d47b0ace7a236a9136"
)
# Start at the lower bound already used by the two source manifests. The
# owner can substitute verified deployed SDK versions in staging before locking.
SDK_VERSION = "3.922.0"
SHARP_VERSION = "0.35.6"


def write_json(path, data):
    with path.open("x", encoding="utf-8", newline="\n") as output:
        json.dump(data, output, indent=2)
        output.write("\n")


def require_plain_path(path):
    for component in (path, *path.parents):
        if component == ROOT:
            break
        is_junction = getattr(component, "is_junction", lambda: False)
        if component.is_symlink() or is_junction():
            raise ValueError(f"Linked path: {path}")


def verify_sources(review, item):
    name = item["function"]
    if item["sourceZip"] != f"{name}.source.zip":
        raise ValueError(f"Unexpected source archive name: {name}")
    archive = review / item["sourceZip"]
    require_plain_path(archive)
    if hashlib.sha256(archive.read_bytes()).hexdigest() != item["sha256"]:
        raise ValueError(f"Source archive SHA-256 mismatch: {name}")
    entry = f"{name}/index.mjs" if name in NEW_FUNCTIONS else "index.mjs"
    paths = {entry: ROOT / "aws" / name / "index.mjs"}
    if name in REPORT_PROCESSORS:
        paths = {
            "index.mjs": None,
            f"{name}/index.mjs": ROOT / "aws" / name / "index.mjs",
            **{file: ROOT / "aws" / file for file in REPORT_FILES[name]},
        }
    if name == "dms-photo-resize" and "task2-shared/photo-image.mjs" in item["entries"]:
        paths = {
            "index.mjs": None,
            f"{name}/index.mjs": ROOT / "aws" / name / "index.mjs",
            "task2-shared/photo-image.mjs": ROOT / "aws" / "task2-shared" / "photo-image.mjs",
        }
    if name in NEW_FUNCTIONS:
        paths["package.json"] = ROOT / "aws" / name / "package.json"
        for shared in ("assertions.mjs", "endpoint.mjs", "object-existence.mjs"):
            paths[f"task2-shared/{shared}"] = ROOT / "aws" / "task2-shared" / shared
        if name == "dms-photo-operations":
            paths["task2-shared/photo-image.mjs"] = ROOT / "aws" / "task2-shared" / "photo-image.mjs"
    if set(paths) != set(item["entries"]) or item["handler"] != entry.removesuffix(".mjs") + ".handler":
        raise ValueError(f"Unexpected source manifest entries: {name}")
    with ZipFile(archive) as zipped:
        if sorted(zipped.namelist()) != sorted(paths) or zipped.testzip() is not None:
            raise ValueError(f"Unexpected source archive entries: {name}")
        files = {}
        for member, source in paths.items():
            if source is None:
                expected = f'export {{ handler }} from "./{name}/index.mjs";\n'.encode()
            else:
                require_plain_path(source)
                expected = source.read_bytes().replace(b"\r\n", b"\n")
            content = zipped.read(member)
            if content != expected:
                raise ValueError(f"Source changed since review: {member}")
            files[member] = content
    return files


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--source-dir", type=Path, default=REVIEW, help="Reviewed source archive directory")
    parser.add_argument("--output-dir", type=Path, help="New packaging preparation directory")
    parser.add_argument("--function", action="append", choices=sorted(FUNCTIONS),
                        help="Stage only the selected function. May be repeated.")
    args = parser.parse_args()

    review = args.source_dir.absolute()
    manifest = review / "deployment-manifest.json"
    require_plain_path(manifest)
    try:
        items = json.loads(manifest.read_text(encoding="utf-8"))["functions"]
    except PermissionError as error:
        parser.exit(1, f"Cannot read {manifest}. Regenerate the source archives in an owner-accessible directory and pass it with --source-dir.\n")
    expected = set(args.function) if args.function else FUNCTIONS
    if len(items) != len(expected) or {item["function"] for item in items} != expected:
        raise ValueError("Source archives do not match the selected Task 2 functions")
    verified = [(item, verify_sources(review, item)) for item in items]
    work = (args.output_dir or ARTIFACTS / f"task2-lambda-prep-{uuid4().hex}").absolute()
    require_plain_path(work)
    # Persisted release inputs use the parent directory's inherited Windows ACL.
    work.mkdir()
    for name in ("staging", "approved", "cache", "zips", "extracted", "evidence", "layers"):
        (work / name).mkdir()
    packages = []
    for item, files in verified:
        fn = item["function"]
        staging = work / "staging" / fn
        approval = work / "approved" / fn
        staging.mkdir()
        approval.mkdir()
        for member, data in files.items():
            path = staging / member
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_bytes(data)
        versions = {"sharp": SHARP_VERSION, "aws-jwt-verify": "5.2.1"}
        dependencies = {
            dep: versions.get(dep, SDK_VERSION) for dep in item["dependenciesToLock"]
        }
        write_json(approval / "package.json", {
            "name": f"{fn}-lambda", "version": "1.0.0", "private": True,
            "type": "module", "dependencies": dependencies,
        })
        packages.append({
            "function": fn,
            "sourceDirectory": f"aws/{fn}/",
            "sourceZip": item["sourceZip"],
            "sourceSha256": item["sha256"],
            "rollout": item["rollout"],
            "handler": item["handler"],
            "runtime": RUNTIME,
            "architecture": "x86_64",
            "awsTarget": "proposed" if fn in NEW_FUNCTIONS else "owner-confirmed",
            "candidateDirectDependencies": dependencies,
            "packageLock": None,
            "layerDependencies": item["existingLayerDependenciesToVerify"],
            "nativeDependencies": ["Sharp", "libvips"] if "sharp" in dependencies else [],
            "deploymentZip": None,
            "compressedBytes": None,
            "uncompressedBytes": None,
            "deploymentSha256": None,
            "runtimeVerification": "pending",
        })
    write_json(work / "packaging-preparation.json", {
        "status": "PREPARATION ONLY - AWS DEPLOYMENT HOLD",
        "image": IMAGE,
        "platform": "linux/amd64",
        "ownerReportedImageNodeVersion": "v26.15.1",
        "postgresLayer": {
            "name": "dms-postgres-layer", "version": 1, "source": "aws/dms-postgres-layer/",
            "ownerReportedZipSha256": "c28508328b2b913df83dcd0b182992473fbb8e3748dc66d16201cae3202f695d",
            "installedPg": "8.23.1", "reportExportAssociation": "unconfirmed",
        },
        "functions": packages,
    })
    print(work)


if __name__ == "__main__":
    main()
