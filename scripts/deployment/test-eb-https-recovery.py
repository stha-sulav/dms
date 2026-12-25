"""Offline recovery tests with synthetic certificate material and AWS responses."""

import json
import os
import shutil
import stat
import subprocess
import sys
import tempfile
import unittest
from datetime import datetime, timedelta, timezone
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import Mock, patch

platform = next(
    (parent / ".platform" for parent in Path(__file__).resolve().parents if (parent / ".platform/https").is_dir()),
    Path("/host/.platform"),
)
sys.path.insert(0, str(platform / "https"))

import lineage
import recovery
from lineage import Certificate, Failure, Material, dumps
from recovery import Aws, Host, INITIAL_VERSION, IP, Remote, recover

NOW = datetime.now(timezone.utc)
VERSION = "a" * 32
FIXTURE_IP = "192.0.2.17"
CURRENT = Material(Certificate("fixture-cert", b"current", NOW - timedelta(days=1), NOW + timedelta(days=1)),
                   "fixture-key")
EXPIRED = Material(Certificate("expired-cert", b"expired", NOW - timedelta(days=2), NOW - timedelta(days=1)),
                   "expired-key")


class RecoveryTests(unittest.TestCase):
    def setUp(self):
        self.host = Mock(spec=Host)
        self.host.snapshot = Path("snapshot")
        self.host.rotation = Path("rotation")
        self.host.opt_in = Path("initial-approval")
        self.host.pending = Mock()
        self.host.local.return_value = None
        self.host.load_pending.return_value = None
        self.host.local_evidence.return_value = False
        self.host.consume_approval.return_value = False
        self.aws = Mock(spec=Aws)
        self.remote = Remote(None, None)

    def run_recovery(self, failure=None, rotation=False):
        with patch.object(recovery, "read_remote", return_value=self.remote, side_effect=failure), \
                patch.object(recovery, "exists", return_value=rotation), patch.object(recovery, "log"):
            recover(self.host, self.aws)

    def test_initial_generation_requires_confirmed_absence_and_approval(self):
        with self.assertRaisesRegex(Failure, "Initial-generation approval"):
            self.run_recovery()
        self.host.stage.assert_not_called()
        self.aws.initial.assert_not_called()
        self.host.consume_approval.return_value = True
        self.host.stage.return_value = (INITIAL_VERSION, CURRENT)
        self.run_recovery()
        self.host.consume_approval.assert_called_with(self.host.opt_in, "GENERATE_SELF_SIGNED_ONCE\n")
        self.aws.initial.assert_called_once()
        self.host.stage.assert_called_once_with(INITIAL_VERSION)
        self.aws.publish.assert_called_once_with(CURRENT.encode(), INITIAL_VERSION, CURRENT.certificate)

    def test_repeated_execution_and_replacement_restore_without_writes(self):
        self.remote = Remote(VERSION, CURRENT)
        self.run_recovery()
        self.host.save.assert_called_with(self.host.snapshot, CURRENT.encode())
        self.host.local.return_value = CURRENT
        self.host.local_evidence.return_value = True
        self.run_recovery()
        self.host.stage.assert_not_called()
        self.aws.publish.assert_not_called()
        self.host.activate.assert_called_with(CURRENT)

    def test_valid_local_material_is_backed_up_when_remote_is_empty(self):
        self.host.local.return_value = CURRENT
        self.host.local_evidence.return_value = True
        self.run_recovery()
        self.host.stage.assert_not_called()
        self.aws.publish.assert_called_once_with(CURRENT.encode(), None, CURRENT.certificate)

    def test_different_current_backup_does_not_replace_a_valid_local_certificate(self):
        self.host.local.return_value = CURRENT
        other = Material(Certificate("different-cert", b"different", CURRENT.certificate.start,
                                     CURRENT.certificate.end), "different-key")
        self.remote = Remote(VERSION, other)
        with self.assertRaisesRegex(Failure, "certificates differ"):
            self.run_recovery()
        self.host.activate.assert_called_once_with(CURRENT)
        self.aws.publish.assert_not_called()

    def test_local_evidence_is_never_treated_as_empty(self):
        self.host.local_evidence.return_value = True
        self.host.consume_approval.return_value = True
        with self.assertRaisesRegex(Failure, "explicit replacement"):
            self.run_recovery()
        self.host.stage.assert_not_called()
        self.aws.initial.assert_not_called()

    def test_denied_or_unreachable_backup_keeps_local_and_never_generates(self):
        self.host.local.return_value = CURRENT
        self.host.consume_approval.return_value = True
        for error in (Failure("AWS denied"), recovery.TemporaryFailure("AWS unavailable")):
            with self.subTest(error=error), patch.object(recovery.time, "sleep"):
                with self.assertRaises(Failure):
                    self.run_recovery(error, rotation=True)
        self.host.activate.assert_called_with(CURRENT)
        self.host.stage.assert_not_called()
        self.aws.publish.assert_not_called()

    def test_expired_or_legacy_backup_requires_explicit_versioned_rotation(self):
        for remote in (Remote(VERSION, EXPIRED), Remote(VERSION, None, invalid=True)):
            self.remote = remote
            with self.assertRaises(Failure):
                self.run_recovery()
        self.host.activate.assert_not_called()
        self.host.stage.assert_not_called()
        self.host.consume_approval.return_value = True
        self.host.stage.return_value = (VERSION, CURRENT)
        self.run_recovery(rotation=True)
        self.host.consume_approval.assert_called_once_with(self.host.rotation, f"REPLACE {VERSION}\n")
        self.aws.publish.assert_called_once_with(CURRENT.encode(), VERSION, CURRENT.certificate)

    def test_pending_retry_reuses_certificate_without_new_generation(self):
        self.remote = Remote(VERSION, None, invalid=True)
        self.host.load_pending.return_value = (VERSION, CURRENT)
        self.aws.publish.side_effect = [Failure("failed backup"), None]
        with self.assertRaises(Failure):
            self.run_recovery()
        self.host.pending.unlink.assert_not_called()
        self.run_recovery()
        self.host.pending.unlink.assert_called_once()
        self.host.stage.assert_not_called()

    def test_removed_rotation_approval_cannot_generate_a_certificate(self):
        self.remote = Remote(VERSION, EXPIRED)
        with self.assertRaisesRegex(Failure, "approval was removed"):
            self.run_recovery(rotation=True)
        self.host.stage.assert_not_called()

    def test_pending_retry_does_not_overwrite_changed_remote_version(self):
        self.remote = Remote("b" * 32, None, invalid=True)
        self.host.load_pending.return_value = (VERSION, CURRENT)
        with self.assertRaisesRegex(Failure, "Backup changed"):
            self.run_recovery()
        self.aws.publish.assert_not_called()
        self.host.activate.assert_not_called()


class BackupTests(unittest.TestCase):
    def test_version_listing_requires_a_successful_explicit_empty_list(self):
        aws = Aws()
        with patch.object(aws, "identity", side_effect=[{}, {"Versions": []}]):
            self.assertEqual(aws.versions(), ({}, None))
        with patch.object(aws, "identity", side_effect=[{}, {}]):
            with self.assertRaisesRegex(Failure, "Missing secret version listing"):
                aws.versions()

    def test_replacement_publishes_against_the_expected_current_version(self):
        aws = Aws()
        with patch.object(aws, "put") as put, patch.object(aws, "promote") as promote, \
                patch.object(aws, "get", return_value=CURRENT.encode()):
            version = aws.publish(CURRENT.encode(), VERSION, CURRENT.certificate)
        put.assert_called_once_with(version, CURRENT.encode(), "DMSCandidate")
        promote.assert_called_once_with(version, VERSION)

    def test_missing_or_denied_version_data_never_looks_empty(self):
        aws = Mock(spec=Aws)
        aws.versions.return_value = ({VERSION: ["DMSCandidate"]}, None)
        with self.assertRaisesRegex(Failure, "without AWSCURRENT"):
            recovery.read_remote(aws, Mock())
        aws.versions.return_value = ({VERSION: ["AWSCURRENT"]}, VERSION)
        aws.get.side_effect = Failure("AWS denied")
        with self.assertRaisesRegex(Failure, "AWS denied"):
            recovery.read_remote(aws, Mock())
        aws.get.side_effect = None
        aws.get.return_value = dumps({"former": "workflow"})
        self.assertTrue(recovery.read_remote(aws, Mock()).invalid)

    def test_aws_secret_json_uses_protected_file_and_never_appears_in_args(self):
        with tempfile.TemporaryDirectory(dir=Path.cwd()) as directory:
            staging = Path(directory)
            secret = "synthetic-private-data"

            def cli(args, **kwargs):
                self.assertNotIn(secret, " ".join(args))
                self.assertNotIn("input", kwargs)
                request = Path(args[-1].removeprefix("file://"))
                self.assertEqual(request.parent.parent, staging)
                self.assertEqual(json.loads(request.read_bytes())["SecretString"], secret)
                if os.name == "posix":
                    self.assertEqual(stat.S_IMODE(request.stat().st_mode), 0o600)
                    self.assertEqual(stat.S_IMODE(request.parent.stat().st_mode), 0o700)
                return SimpleNamespace(returncode=0, stdout=b"{}", stderr=b"")

            with patch.object(recovery, "SECRET_TMP", staging), patch.object(recovery.subprocess, "run", side_effect=cli):
                Aws().call("secretsmanager", "put-secret-value", SecretString=secret)
            self.assertEqual(list(staging.iterdir()), [])

    def test_aws_denial_and_transport_error_are_distinct_from_empty(self):
        for stderr, error in ((b"AccessDeniedException", Failure),
                              (b"Could not connect to the endpoint URL", recovery.TemporaryFailure)):
            with self.subTest(stderr=stderr), patch.object(
                recovery.subprocess, "run", return_value=SimpleNamespace(returncode=1, stderr=stderr)
            ):
                with self.assertRaises(error):
                    Aws().versions()


class ActivationTests(unittest.TestCase):
    def test_failed_nginx_reload_or_probe_restores_previous_target(self):
        for fail_reload in (True, False):
            with self.subTest(fail_reload=fail_reload), tempfile.TemporaryDirectory(dir=Path.cwd()) as directory:
                root = Path(directory)
                host = Host(state=root, runtime=root / "run", legacy=root / "legacy")
                target = ["generation-previous"]
                host.active_target = lambda: target[0]
                host.switch = Mock(side_effect=lambda value: target.__setitem__(0, value))
                host.reload = Mock(side_effect=[Failure("invalid nginx"), None] if fail_reload else None)

                def check_permissions(_path):
                    key = next(host.runtime.glob("generation-*/privkey.pem"))
                    self.assertEqual(key.read_text(), CURRENT.key)
                    if os.name == "posix":
                        self.assertEqual(stat.S_IMODE(key.stat().st_mode), 0o600)
                    return False

                if not fail_reload:
                    host.reload.side_effect = lambda: check_permissions(root) if target[0] != "generation-previous" else None
                with patch.object(recovery, "read", return_value="synthetic nginx input"), \
                        patch.object(recovery, "trusted_dir"), patch.object(recovery, "verified_https", return_value=False), \
                        patch.object(recovery.time, "sleep"):
                    with self.assertRaises(Failure):
                        host.activate(CURRENT)
                self.assertEqual(target[0], "generation-previous")
                self.assertEqual(host.reload.call_count, 2)
                self.assertEqual(list(host.runtime.iterdir()), [])


@unittest.skipUnless(shutil.which("openssl"), "OpenSSL unavailable")
class CertificateTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory(dir=Path.cwd())
        self.addCleanup(temp.cleanup)
        self.scratch = Path(temp.name)
        self.addCleanup(patch.stopall)
        patch.object(lineage, "IP", FIXTURE_IP).start()
        self.material = lineage.generate(self.scratch)

    def test_self_signed_certificate_has_one_year_validity_and_matches_key(self):
        cert = self.material.certificate
        self.assertTrue(cert.current)
        self.assertEqual(cert.end - cert.start, timedelta(days=365))
        restored = lineage.decode(self.material.encode(),
                                 lambda pem, key: lineage.inspect_certificate(pem, key, self.scratch))
        self.assertEqual(cert.der, restored.certificate.der)

    def test_invalid_pem_wrong_san_and_key_mismatch_are_rejected(self):
        cert, key = self.material.certificate.pem, self.material.key
        with self.assertRaisesRegex(Failure, "format"):
            lineage.inspect_certificate("invalid", key, self.scratch)
        with patch.object(lineage, "IP", "192.0.2.18"), self.assertRaisesRegex(Failure, "IP SAN"):
            lineage.inspect_certificate(cert, key, self.scratch)
        other = lineage.generate(self.scratch)
        with self.assertRaisesRegex(Failure, "do not match"):
            lineage.inspect_certificate(cert, other.key, self.scratch)

    def test_broken_self_signature_is_rejected(self):
        result = subprocess.run(["openssl", "x509", "-badsig"], input=self.material.certificate.pem.encode("ascii"),
                                capture_output=True, check=True)
        with self.assertRaisesRegex(Failure, "self-signature"):
            lineage.inspect_certificate(result.stdout.decode("ascii").replace("\r\n", "\n"),
                                        self.material.key, self.scratch)

    def test_expired_certificate_is_validated_but_cannot_activate(self):
        cert = self.material.certificate

        class Future(datetime):
            @classmethod
            def now(cls, tz=None):
                return cert.end + timedelta(days=1)

        with patch.object(lineage, "datetime", Future):
            expired = lineage.inspect_certificate(cert.pem, self.material.key, self.scratch)
            self.assertFalse(expired.certificate.current)
            with self.assertRaisesRegex(Failure, "Expired"):
                Host().activate(expired)


if __name__ == "__main__":
    unittest.main(verbosity=2)
