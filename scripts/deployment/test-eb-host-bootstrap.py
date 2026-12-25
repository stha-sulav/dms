"""Synthetic archive and SSM bootstrap checks. No platform or AWS calls."""

import gzip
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
from unittest.mock import Mock, call, patch


SOURCE = Path(__file__).with_name("eb-host-bootstrap.py")
BOOT = runpy.run_path(str(SOURCE))
GLOBALS = BOOT["install_payload"].__globals__
ROOT = Path(__file__).resolve().parents[2] if SOURCE.parent.name == "deployment" else Path("/release")
HOST = ROOT if SOURCE.parent.name == "deployment" else Path("/host")
PROCFILE = SOURCE.with_name("Procfile.protected") if HOST == ROOT else ROOT / "Procfile"
PAYLOAD_FILE = ".platform/https/recovery.py"


def fixture(extra=(), omit=()):
    archive = io.BytesIO()
    with tarfile.open(fileobj=archive, mode="w:gz", format=tarfile.PAX_FORMAT) as stream:
        for name in sorted(BOOT["FILES"] - set(omit)):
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

    def test_rejects_links_in_place_of_allowed_members(self):
        for kind in (tarfile.SYMTYPE, tarfile.LNKTYPE):
            entry = tarfile.TarInfo(PAYLOAD_FILE)
            entry.type = kind
            entry.linkname = ".platform/https/lineage.py"
            with self.assertRaises(BOOT["Rejected"]):
                BOOT["unpack"](fixture([entry], omit=[PAYLOAD_FILE]), self.root)
            self.assertEqual(list(self.root.iterdir()), [])

    def test_rejects_appended_archive(self):
        with self.assertRaisesRegex(BOOT["Rejected"], "trailing data"):
            BOOT["unpack"](fixture() + gzip.compress(b"second payload"), self.root)
        self.assertEqual(list(self.root.iterdir()), [])

    def mock_deployment(self):
        helper = Mock()
        helper.STATE = self.root / "isolation"
        helper.UNITS = self.root / "units"
        helper.PERSISTENT_UNITS = self.root / "persistent-units"
        helper.WEB_UNIT = "web.service"
        helper.systemctl.return_value = "loaded\n"
        helper.DROPIN = "90-dms-aws-isolation.conf"
        helper.read_file.return_value = (b"fixture nginx input", 0o600)
        dropin = helper.PERSISTENT_UNITS / "web.service.d" / helper.DROPIN
        helper.isolation_payload.return_value = [(dropin, b"web drop-in", 0o644)]
        stored = {}
        helper.optional_read.side_effect = stored.get
        helper.publish.side_effect = lambda path, data, mode: stored.update({path: (data, mode)})
        helper.close_gate.side_effect = lambda path: stored.pop(path, None)
        commands = Mock()
        overrides = {"STATE": self.root, "HTTPS_APPROVAL": self.root / "https/private/recovery-approved",
                     "command": commands, "prepare_https_directories": Mock(), "close_https_gate": Mock()}
        for mock in (patch.dict(GLOBALS, overrides),
                     patch.object(importlib.util, "module_from_spec", return_value=helper),
                     patch.object(importlib.machinery.SourceFileLoader, "exec_module")):
            mock.start()
            self.addCleanup(mock.stop)
        return helper, stored, commands, dropin

    def install(self):
        BOOT["install_payload"](self.root, b"fixture digest")

    def test_same_payload_rechecks_effective_state_without_reinstalling(self):
        helper, stored, commands, dropin = self.mock_deployment()
        self.install()
        helper.publish.reset_mock()
        helper.stop_web.reset_mock()
        commands.reset_mock()
        self.install()
        helper.publish.assert_not_called()
        helper.stop_web.assert_not_called()
        self.assertEqual(commands.call_args_list, [
            call("/usr/bin/python3", "-I", "-B", str(helper.STATE / "broker.py"), "verify-host"),
        ])
        self.assertEqual(stored[dropin], (b"web drop-in", 0o644))

    def test_matching_markers_do_not_hide_missing_modified_or_mismoded_file(self):
        helper, stored, _, dropin = self.mock_deployment()
        self.install()
        for path, damage in ((dropin, None), (dropin, (b"changed contents", 0o644)),
                             (dropin, (b"web drop-in", 0o600)),
                             (helper.STATE / "proxy/dms-http.conf", (b"unsafe config", 0o644))):
            with self.subTest(path=path, damage=damage):
                original = stored[path]
                if damage is None:
                    del stored[path]
                else:
                    stored[path] = damage
                self.install()
                self.assertEqual(stored[path], original)
                self.assertEqual(stored[self.root / "installed"], (b"fixture digest", 0o600))
                self.assertIn(helper.STATE / "ready", stored)

    def test_changed_effective_units_block_activation_and_close_stale_gate(self):
        helper, stored, commands, _ = self.mock_deployment()
        self.install()
        commands.reset_mock()
        def reject_units(*args):
            if args[-1] in ("verify-host", "verify-units"):
                raise subprocess.CalledProcessError(1, args)
        commands.side_effect = reject_units
        with self.assertRaises(subprocess.CalledProcessError):
            self.install()
        self.assertNotIn(helper.STATE / "ready", stored)
        self.assertFalse(any("nginx.service" in args and args[1] == "start"
                             for args, _ in commands.call_args_list))

    def test_failed_refresh_proxy_start_or_final_verification_leaves_gate_closed(self):
        helper, stored, commands, _ = self.mock_deployment()
        for failure in ("dms-aws-credential-refresh.service", "start-nginx", "verify-host"):
            with self.subTest(failure=failure):
                def reject(*args):
                    if args[-1] == failure or (
                        args[1] == "start" and failure in ("start-nginx", "dms-aws-credential-refresh.service")
                        and ("nginx.service" if failure == "start-nginx" else failure) in args
                    ):
                        raise subprocess.CalledProcessError(1, args)
                commands.side_effect = reject
                with self.assertRaises(subprocess.CalledProcessError):
                    self.install()
                self.assertNotIn(helper.STATE / "ready", stored)
                self.assertEqual(commands.call_args_list[-1], call("/usr/bin/systemctl", "stop", "nginx.service"))
        commands.side_effect = None
        self.install()
        self.assertIn(helper.STATE / "ready", stored)

    def test_interrupted_publication_leaves_gate_closed_and_retry_repairs(self):
        helper, stored, _, dropin = self.mock_deployment()
        self.install()
        del stored[dropin]
        original = helper.publish.side_effect
        def interrupt(path, data, mode):
            if path == dropin:
                raise KeyboardInterrupt()
            original(path, data, mode)
        helper.publish.side_effect = interrupt
        with self.assertRaises(KeyboardInterrupt):
            self.install()
        self.assertNotIn(helper.STATE / "ready", stored)
        helper.publish.side_effect = original
        self.install()
        self.assertIn(helper.STATE / "ready", stored)

    def test_legacy_dropin_is_migrated_only_when_it_matches(self):
        helper, stored, _, dropin = self.mock_deployment()
        legacy = helper.UNITS / "web.service.d" / helper.DROPIN
        stored[legacy] = (b"unknown override", 0o644)
        with self.assertRaisesRegex(BOOT["Rejected"], "Unexpected legacy"):
            self.install()
        self.assertIn(legacy, stored)
        self.assertNotIn(helper.STATE / "ready", stored)
        stored[legacy] = (b"web drop-in", 0o644)
        self.install()
        self.assertNotIn(legacy, stored)
        self.assertIn(dropin, stored)

    def test_first_boot_stages_without_registration_then_activates_registered_web(self):
        helper, stored, commands, dropin = self.mock_deployment()
        helper.systemctl.return_value = "not-found\n"
        BOOT["install_payload"](self.root, b"fixture digest", stage_only=True)
        self.assertIn(dropin, stored)
        self.assertIn(helper.STATE / "static-sha256.json", stored)
        self.assertIn(helper.STATE / "ready", stored)
        self.assertFalse(any(args[1] == "start" for args, _ in commands.call_args_list))
        self.assertTrue(any(args[-1] == "verify-static" for args, _ in commands.call_args_list))
        helper.systemctl.return_value = "loaded\n"
        commands.reset_mock()

        def check_runtime(*args):
            if args[-1] == "verify-host" and not any(
                previous[1] == "start" and "nginx.service" in previous
                for previous, _ in commands.call_args_list
            ):
                raise subprocess.CalledProcessError(1, args)

        commands.side_effect = check_runtime
        BOOT["install_payload"](self.root, b"fixture digest", start_web=True)
        self.assertEqual(commands.call_args_list[-1], call("/usr/bin/systemctl", "start", "web.service"))

    def test_matching_stage_without_web_does_not_stop_services(self):
        helper, _, commands, _ = self.mock_deployment()
        helper.systemctl.return_value = "not-found\n"
        self.install()
        commands.reset_mock()
        helper.stop_web.reset_mock()
        self.install()
        helper.stop_web.assert_not_called()
        self.assertEqual(commands.call_args.args[-1], "verify-static")

    def test_eb_deregistration_keeps_host_files_and_registration_rechecks_runtime(self):
        helper, stored, commands, dropin = self.mock_deployment()
        self.install()
        baseline = dict(stored)
        helper.systemctl.return_value = "not-found\n"
        self.install()
        self.assertEqual(stored, baseline)
        helper.systemctl.return_value = "loaded\n"
        self.install()
        self.assertEqual(commands.call_args.args[-1], "verify-host")
        self.assertEqual(stored[dropin], baseline[dropin])

    def test_retry_with_intact_static_files_keeps_existing_https_approval(self):
        helper, _, commands, _ = self.mock_deployment()
        self.install()
        helper.publish.reset_mock()
        commands.reset_mock()

        def check_runtime(*args):
            if args[-1] == "verify-host" and len(commands.call_args_list) == 1:
                raise subprocess.CalledProcessError(1, args)

        commands.side_effect = check_runtime
        self.install()
        helper.publish.assert_not_called()
        self.assertTrue(any(args[-1] == "verify-units" for args, _ in commands.call_args_list))

    def test_procfile_only_dispatches_to_the_host_launcher(self):
        procfile = PROCFILE.read_text()
        self.assertEqual(procfile, "web: /etc/dms-aws-isolation/start-web\n")
        launcher = (HOST / ".platform/aws-isolation/start-web").read_text()
        self.assertLess(launcher.index("verify-web"), launcher.index("exec node server.js"))
        self.assertIn("set -euo pipefail", launcher)

    @unittest.skipUnless(os.name == "posix" and shutil.which("bash"), "Requires POSIX Bash")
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
        procfile = PROCFILE.read_text().split()[1]
        self.assertFalse(Path(procfile).exists())
        result = subprocess.run(["/bin/bash", "-c", procfile], capture_output=True)
        self.assertEqual(result.returncode, 127)


if __name__ == "__main__":
    unittest.main()
