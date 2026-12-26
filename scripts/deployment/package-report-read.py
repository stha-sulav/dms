"""Assemble Report Read with dependencies from the retained Linux packages."""

from argparse import ArgumentParser
from hashlib import sha256
from pathlib import Path, PurePosixPath
from stat import S_IFMT, S_IFREG
from zipfile import ZIP_DEFLATED, ZipFile, ZipInfo


ROOT = Path(__file__).resolve().parents[2]
ARTIFACTS = ROOT / "artifacts/aws"
READ = ARTIFACTS / "task2-s3-missing-candidates/linux-zips/dms-report-read.zip"
REQUEST = ARTIFACTS / "task2-report-cognito-subject-fix/dms-report-request.zip"
READ_SHA256 = "e38d6ab806fd622990bffc2712fdfc8a0541fa5b0e1fd94684c955e4004063cb"
REQUEST_SHA256 = "03b81d3bb1ce3e10c4b96323316671aae224028d0a1d3b74fa7aadfa5d965a27"
SOURCE = (
    "dms-report-read/index.mjs",
    "dms-report-request/patient-authorization.mjs",
    "report-job.mjs",
    "report-ownership.mjs",
    "task2-shared/object-existence.mjs",
)


def check_input(path, digest):
    if not path.resolve().is_relative_to(ROOT) or path.resolve() != path:
        raise ValueError(f"Expected an unlinked workspace input at {path}")
    if sha256(path.read_bytes()).hexdigest() != digest:
        raise ValueError(f"Stored archive digest differs at {path}")


def write_entry(output, name, contents):
    path = PurePosixPath(name)
    if path.is_absolute() or ".." in path.parts or "\\" in name or ":" in name:
        raise ValueError(f"Unsafe archive path {name}")
    entry = ZipInfo(name)
    entry.create_system = 3
    entry.external_attr = (S_IFREG | 0o644) << 16
    output.writestr(entry, contents, compress_type=ZIP_DEFLATED, compresslevel=9)


def copy_dependencies(source, output, prefixes):
    for member in source.infolist():
        if member.is_dir() or not member.filename.startswith(prefixes):
            continue
        if S_IFMT(member.external_attr >> 16) not in (0, S_IFREG):
            raise ValueError(f"Expected a regular archive member at {member.filename}")
        if member.filename.endswith((".node", ".dll", ".so", ".exe")):
            raise ValueError(f"Unexpected native dependency at {member.filename}")
        write_entry(output, member.filename, source.read(member))


def main():
    parser = ArgumentParser()
    parser.add_argument("--output", type=Path, required=True)
    args = parser.parse_args()
    if args.output.name != str(args.output) or not args.output.name.startswith("task2-"):
        parser.error("--output must be a new task2- directory name under artifacts/aws")
    check_input(READ, READ_SHA256)
    check_input(REQUEST, REQUEST_SHA256)
    directory = ARTIFACTS / args.output
    if directory.parent.resolve() != directory.parent:
        raise ValueError("Expected an unlinked output parent")
    directory.mkdir()
    package = directory / "dms-report-read.zip"
    with ZipFile(READ) as read, ZipFile(REQUEST) as request, ZipFile(package, "x") as output:
        for name in SOURCE:
            path = ROOT / "aws" / name
            if path.resolve() != path:
                raise ValueError(f"Expected an unlinked source at {path}")
            contents = path.read_bytes().replace(b"\r\n", b"\n")
            if name != SOURCE[0]:
                retained = read if name == SOURCE[-1] else request
                if contents != retained.read(name).replace(b"\r\n", b"\n"):
                    raise ValueError(f"Verified baseline differs for {name}")
            write_entry(output, name, contents)
        # Both packages use the same resolved Lambda client dependency tree.
        # Read already bundles the client's shared AWS SDK and Smithy packages.
        copy_dependencies(read, output, ("node_modules/",))
        copy_dependencies(request, output, (
            "node_modules/@aws-sdk/client-lambda/",
            "node_modules/aws-jwt-verify/",
        ))
    with ZipFile(package) as archive:
        names = archive.namelist()
        if archive.testzip() is not None or len(set(names)) != len(names):
            raise ValueError("Archive integrity check failed")
        assert set(SOURCE).issubset(names)
        for name in ("@aws-sdk/client-lambda", "aws-jwt-verify"):
            assert f"node_modules/{name}/package.json" in names
    digest = sha256(package.read_bytes()).hexdigest()
    package.with_suffix(".zip.sha256").write_text(f"{digest}  {package.name}\n", encoding="ascii")
    print(f"{package}\nSHA-256 {digest}")


if __name__ == "__main__":
    main()
