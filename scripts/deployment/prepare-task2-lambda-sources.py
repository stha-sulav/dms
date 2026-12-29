"""Create reproducible review ZIPs from an explicit Task 2 source allowlist."""

import argparse
import hashlib
import json
from pathlib import Path
from uuid import uuid4
from zipfile import ZIP_DEFLATED, ZipFile, ZipInfo


ROOT = Path(__file__).resolve().parents[2]
AWS = ROOT / "aws"
S3 = "@aws-sdk/client-s3"
DDB = "@aws-sdk/client-dynamodb"
PRESIGNER = "@aws-sdk/s3-request-presigner"
REPORT_PROCESSORS = {"dms-report-request", "dms-report-export", "dms-report-failure"}
FUNCTIONS = {
    "dms-notification-handler": ("deferred", [DDB], ["pg"], []),
    "dms-notification-publisher": ("deferred", [DDB, "@aws-sdk/client-sns"], [], []),
    "dms-photo-operations": (
        "required-photo", [S3, PRESIGNER, "sharp"], [],
        ["assertions.mjs", "endpoint.mjs", "object-existence.mjs", "photo-image.mjs"],
    ),
    "dms-photo-resize": ("required-photo", [S3, "sharp"], [], ["photo-image.mjs"]),
    "dms-report-export": ("deferred", [DDB, S3], ["pg"], []),
    "dms-report-failure": ("deferred", [DDB], [], []),
    "dms-report-read": (
        "required-report", [DDB, S3, PRESIGNER], [],
        ["assertions.mjs", "endpoint.mjs", "object-existence.mjs"],
    ),
    "dms-report-request": (
        "deferred", [DDB, "@aws-sdk/client-lambda", "@aws-sdk/client-sqs", "aws-jwt-verify"], [], []
    ),
}

REPORT_FILES = {
    "dms-report-request": [
        "report-job.mjs", "report-ownership.mjs",
        "dms-report-request/patient-authorization.mjs",
    ],
    "dms-report-export": ["report-job.mjs", "report-ownership.mjs", "report-postgres.mjs"],
    "dms-report-failure": ["report-job.mjs"],
}


def require_plain_path(path):
    for part in (path, *path.parents):
        if part == ROOT:
            break
        is_junction = getattr(part, "is_junction", lambda: False)
        if part.is_symlink() or is_junction():
            raise ValueError(f"Linked path: {path}")


def source_bytes(relative):
    path = AWS / relative
    require_plain_path(path)
    if not path.is_file() or path.stat().st_nlink != 1:
        raise ValueError(f"Expected a regular source file: {relative}")
    return path.read_bytes().replace(b"\r\n", b"\n")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--output-dir", type=Path, help="New source archive directory")
    parser.add_argument("--function", action="append", choices=FUNCTIONS,
                        help="Package only the selected function. May be repeated.")
    args = parser.parse_args()

    parent = ROOT / "artifacts" / "aws"
    output = (args.output_dir or parent / f"task2-lambda-sources-{uuid4().hex}").absolute()
    require_plain_path(output)
    if args.output_dir is None:
        parent.mkdir(parents=True, exist_ok=True)
    # Persisted release inputs use the parent directory's inherited Windows ACL.
    output.mkdir()
    manifest = {"status": "SOURCE REVIEW ONLY", "functions": []}
    sums = []
    for name, (rollout, dependencies, layers, shared) in FUNCTIONS.items():
        if args.function and name not in args.function:
            continue
        nested = bool(shared)
        entry = f"{name}/index.mjs" if nested else "index.mjs"
        handler = entry.removesuffix(".mjs") + ".handler"
        paths = {entry: f"{name}/index.mjs"}
        if name in REPORT_PROCESSORS:
            paths = {
                "index.mjs": None,
                f"{name}/index.mjs": f"{name}/index.mjs",
                **{file: file for file in REPORT_FILES[name]},
            }
        if name == "dms-photo-resize":
            paths["index.mjs"] = None
            handler = "index.handler"
        paths.update({f"task2-shared/{file}": f"task2-shared/{file}" for file in shared})
        if name in {"dms-report-read", "dms-photo-operations"}:
            paths["package.json"] = f"{name}/package.json"

        name_of_zip = f"{name}.source.zip"
        archive = output / name_of_zip
        with ZipFile(archive, "w", compression=ZIP_DEFLATED, compresslevel=9) as zipped:
            for zip_path, source in sorted(paths.items()):
                info = ZipInfo(zip_path, (1980, 1, 1, 0, 0, 0))
                info.create_system = 3
                info.external_attr = 0o100644 << 16
                content = (
                    source_bytes(source) if source is not None
                    else f'export {{ handler }} from "./{name}/index.mjs";\n'.encode()
                )
                zipped.writestr(info, content, compress_type=ZIP_DEFLATED, compresslevel=9)
        with ZipFile(archive) as zipped:
            if zipped.testzip() is not None or zipped.namelist() != sorted(paths):
                raise ValueError(f"Source archive validation failed for {name}")
        sha256 = hashlib.sha256(archive.read_bytes()).hexdigest()
        sums.append(f"{sha256}  {name_of_zip}\n")
        manifest["functions"].append({
            "function": name,
            "rollout": rollout,
            "handler": handler,
            "sourceZip": name_of_zip,
            "sha256": sha256,
            "entries": sorted(paths),
            "dependenciesToLock": dependencies,
            "existingLayerDependenciesToVerify": layers,
            "runtimeAndArchitecture": "confirm target; AL2023 Linux required for proposed Sharp build",
            "runtimeZip": None,
            "runtimeVerification": "pending",
        })
    (output / "SHA256SUMS").write_text("".join(sums), encoding="utf-8", newline="\n")
    (output / "deployment-manifest.json").write_text(
        json.dumps(manifest, indent=2) + "\n", encoding="utf-8", newline="\n",
    )
    print(output)


if __name__ == "__main__":
    main()
