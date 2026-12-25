"""Synthetic archive and SSM bootstrap checks. No platform or AWS calls."""

import hashlib
import importlib.machinery
import io
import os
from pathlib import Path
import runpy
import shutil
import stat
import subprocess
import tarfile
import tempfile
import unittest
from unittest.mock import Mock, patch


SOURCE = Path(__file__).with_name("eb-host-bootstrap.py")
BOOT = runpy.run_path(str(SOURCE))
GLOBALS = BOOT["install_payload"].__globals__
ROOT = Path(__file__).resolve().parents[2] if SOURCE.parent.name == "deployment" else Path("/release")
HOST = ROOT if SOURCE.parent.name == "deployment" else Path("/host")
PAYLOAD_FILE = ".platform/https/recovery.py"


def fixture(extra=()):
    archive = io.BytesIO()
    with tarfile.open(fileobj=archive, mode="w:gz", format=tarfile.PAX_FORMAT) as stream:
        for name in sorted(BOOT["FILES"]):
            data = b"synthetic"
            entry = tarfile.TarInfo(name)
            entry.size = len(data)
            stream.addfile(entry, io.BytesIO(data))
        for entry in extra:
            stream.addfile(entry, io.BytesIO())
    return archive.getvalue()


class HostBootstrapTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory(dir=Path.cwd())
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)

    def test_independent_digest_is_required(self):
        data = fixture()
        path = self.root / "payload.tar.gz"
        path.write_bytes(data)
        self.assertEqual(BOOT["verify_payload"](path, hashlib.sha256(data).hexdigest()), data)
        with self.assertRaisesRegex(BOOT["Rejected"], "SHA256"):
            BOOT["verify_payload"](path, "0" * 64)
        with self.assertRaisesRegex(BOOT["Rejected"], "independently verified"):
            BOOT["verify_payload"](path, "")

    def test_rejects_unsafe_and_unexpected_members_before_extracting(self):
        unexpected = [tarfile.TarInfo(name) for name in (
            "../outside", "/etc/unsafe", ".platform/https/../private.key",
            ".platform/hooks/postdeploy/unsafe.sh", PAYLOAD_FILE, ".platform/https/wheels/obsolete.whl",
        )]
        extended_path = tarfile.TarInfo(".platform/https/extended-path-fixture")
        extended_path.pax_headers = {"path": "../outside"}
        unexpected.append(extended_path)
        for kind in (tarfile.SYMTYPE, tarfile.LNKTYPE, tarfile.FIFOTYPE):
            entry = tarfile.TarInfo(PAYLOAD_FILE)
            entry.type = kind
            entry.linkname = "../outside"
            unexpected.append(entry)
        for entry in unexpected:
            with self.subTest(entry=entry.name, kind=entry.type):
                with self.assertRaises(BOOT["Rejected"]):
                    BOOT["unpack"](fixture([entry]), self.root)
                self.assertEqual(list(self.root.iterdir()), [])

    def test_extraction_ignores_archive_ownership_and_keeps_files_private(self):
        BOOT["unpack"](fixture(), self.root)
        self.assertEqual((self.root / PAYLOAD_FILE).read_bytes(), b"synthetic")
        for path in self.root.rglob("*"):
            if os.name == "posix":
                info = path.stat()
                self.assertEqual(info.st_uid, os.geteuid())
                if path.is_file():
                    self.assertEqual(stat.S_IMODE(info.st_mode), 0o600)

    def test_same_payload_does_not_reinstall_or_start_recovery(self):
        helper = Mock()
        helper.STATE = self.root / "isolation"
        helper.UNITS = self.root / "units"
        stored = {}
        helper.optional_read.side_effect = stored.get
        helper.read_file.return_value = (b"fixture nginx input", 0o600)
        helper.publish.side_effect = lambda path, data, mode: stored.update({path: (data, mode)})
        helper.install.side_effect = lambda _: stored.update({helper.STATE / "ready": (b"installed\n", 0o644)})
        commands = Mock()
        with patch.dict(GLOBALS, {"STATE": self.root, "HTTPS_APPROVAL": self.root / "uninstalled/approval",
                                  "command": commands}), (
            patch.object(importlib.util, "module_from_spec", return_value=helper)
        ), patch.object(importlib.machinery.SourceFileLoader, "exec_module"):
            for _ in range(2):
                BOOT["install_payload"](self.root, b"fixture digest")
        helper.install.assert_called_once_with(self.root)
        self.assertEqual(sum(args.args[0] == "/usr/bin/python3" for args in commands.call_args_list), 1)
        self.assertFalse(any(args.args[-1] == "dms-https-renew.service" for args in commands.call_args_list))

    def test_procfile_only_dispatches_to_the_host_launcher(self):
        procfile = (ROOT / "Procfile").read_text()
        self.assertEqual(procfile, "web: /etc/dms-aws-isolation/start-web\n")
        launcher = (HOST / ".platform/aws-isolation/start-web").read_text()
        self.assertLess(launcher.index("verify-web"), launcher.index("exec node server.js"))
        self.assertIn("set -euo pipefail", launcher)

    @unittest.skipUnless(shutil.which("bash"), "Requires Bash")
    def test_launcher_stops_before_node_when_broker_denies_startup(self):
        launcher = (HOST / ".platform/aws-isolation/start-web").read_text()
        (self.root / "mock-broker").write_bytes(b"exit 19\n")
        script = self.root / "start-web"
        script.write_bytes(launcher.replace("/usr/bin/python3 -I -B /etc/dms-aws-isolation/broker.py",
                                           "bash ./mock-broker").replace("exec node server.js",
                                           "touch node-started").encode("ascii"))
        result = subprocess.run(["bash", "./start-web"], cwd=self.root, capture_output=True)
        self.assertEqual(result.returncode, 19)
        self.assertFalse((self.root / "node-started").exists())

    @unittest.skipUnless(os.name == "posix" and os.geteuid() == 0, "Requires root and POSIX permissions")
    def test_writable_bootstrap_directory_is_rejected(self):
        self.root.chmod(0o777)
        with self.assertRaisesRegex(BOOT["Rejected"], "directory"):
            BOOT["protect_directory"](self.root)

    @unittest.skipUnless(os.name == "posix", "Requires the Linux Procfile command environment")
    def test_startup_fails_when_host_launcher_is_missing(self):
        procfile = (ROOT / "Procfile").read_text().split()[1]
        self.assertFalse(Path(procfile).exists())
        result = subprocess.run(["/bin/bash", "-c", procfile], capture_output=True)
        self.assertEqual(result.returncode, 127)


if __name__ == "__main__":
    unittest.main()
