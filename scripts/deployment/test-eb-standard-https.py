"""Offline checks for the standard HTTPS installer and certificate workflow."""

import json
from pathlib import Path
import runpy
import shutil
import ssl
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch


HERE = Path(__file__).resolve().parent
GENERATOR = runpy.run_path(str(HERE / "generate-eb-tls.py"))
TLS = GENERATOR["TLS"]
HOST = TLS["HOSTNAME"]


def cli_response(payload):
    return json.dumps(json.dumps(payload)).encode("ascii")


class StandardHttpsTest(unittest.TestCase):
    def test_fetches_only_current_secret_with_instance_credentials(self):
        download = TLS["download_secret"]
        with patch.dict(download.__globals__, {"run": unittest.mock.Mock(return_value=b'"value"')}):
            with patch.object(shutil, "which", return_value="/usr/bin/aws"):
                self.assertEqual(download(), b'"value"')
            args, kwargs = download.__globals__["run"].call_args
        command = args[0]
        self.assertIn("dms/https/elastic-beanstalk", command)
        self.assertIn("AWSCURRENT", command)
        self.assertIn("us-east-1", command)
        self.assertNotIn("--debug", command)
        self.assertEqual(kwargs["env"]["AWS_SHARED_CREDENTIALS_FILE"], "/dev/null")
        self.assertNotIn("AWS_ACCESS_KEY_ID", kwargs["env"])

    def test_recovery_renewal_and_invalid_secret_leave_active_tls_intact(self):
        openssl = GENERATOR["openssl"]

        def noninteractive(*arguments, interactive=False):
            if "-keyout" in arguments and interactive:
                arguments = (*arguments, "-passout", "pass:synthetic-test-only")
            if "-CAkey" in arguments:
                arguments = (*arguments, "-passin", "pass:synthetic-test-only")
            openssl(*arguments)

        with TemporaryDirectory(dir=HERE.parents[1], prefix=".dms-eb-tls-test-") as temporary:
            work = Path(temporary)
            ca, initial, renewal = (work / name for name in ("ca", "initial", "renewal"))
            with patch.dict(GENERATOR["create_ca"].__globals__, {"openssl": noninteractive}):
                GENERATOR["create_ca"](ca)
                GENERATOR["create_server"](initial, ca)
                GENERATOR["verify_server"](initial, ca)
                GENERATOR["create_server"](renewal, ca)
            self.assertIn(b"BEGIN ENCRYPTED PRIVATE KEY", (ca / "ca-key.pem").read_bytes())
            payload = json.loads((initial / "secret-payload.json").read_text())
            renewed = json.loads((renewal / "secret-payload.json").read_text())
            self.assertNotEqual(payload["certificatePem"], renewed["certificatePem"])

            install = TLS["install"]
            first, replacement = work / "first-host", work / "replacement-host"
            first.mkdir()
            replacement.mkdir()
            install(cli_response(payload), first)
            original = (first / "server.pem").read_bytes()
            install(cli_response(payload), first)
            install(cli_response(payload), replacement)
            self.assertEqual((replacement / "server.pem").read_bytes(), original)
            for invalid in (
                {**renewed, "hostname": "wrong.invalid"},
                {**renewed, "privateKeyPem": payload["privateKeyPem"]},
                {**renewed, "schemaVersion": True},
                {**renewed, "caSigningKeyPem": "forbidden"},
                {**renewed, "privateKeyPem": "not a PEM"},
            ):
                with self.assertRaises(ValueError):
                    install(cli_response(invalid), first)
                self.assertEqual((first / "server.pem").read_bytes(), original)
            install(cli_response(renewed), first)
            self.assertNotEqual((first / "server.pem").read_bytes(), original)

            server_context = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
            server_context.load_cert_chain(first / "server.pem")
            client_context = ssl.create_default_context(cafile=ca / "ca.pem")
            client_in, client_out, server_in, server_out = (ssl.MemoryBIO() for _ in range(4))
            client = client_context.wrap_bio(client_in, client_out, server_hostname=HOST)
            server = server_context.wrap_bio(server_in, server_out, server_side=True)
            for _ in range(12):
                completed = 0
                for connection, outgoing, incoming in ((client, client_out, server_in), (server, server_out, client_in)):
                    try:
                        connection.do_handshake()
                        completed += 1
                    except ssl.SSLWantReadError:
                        pass
                    incoming.write(outgoing.read())
                if completed == 2:
                    break
            self.assertEqual(completed, 2)
            self.assertEqual(client.getpeercert()["subjectAltName"], (("DNS", HOST),))


if __name__ == "__main__":
    unittest.main()
