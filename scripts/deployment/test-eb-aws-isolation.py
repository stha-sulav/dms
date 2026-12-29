"""Offline broker tests. AL2023 packaging also runs the root-only fixture cases."""

from contextlib import redirect_stderr, redirect_stdout
from datetime import datetime, timezone
import errno
from fnmatch import fnmatchcase
import hashlib
from importlib.machinery import SourceFileLoader
from importlib.util import module_from_spec, spec_from_loader
from io import StringIO
import json
import os
from pathlib import Path, PurePosixPath
import shutil
import socket
import stat
import subprocess
import sys
import tempfile
from types import SimpleNamespace
import unittest
from unittest.mock import Mock, call, patch

ROOT = Path(__file__).resolve().parents[2] if Path(__file__).parent.name == "deployment" else Path("/legacy-fixture")
PLATFORM = ROOT / ".platform"
SOURCE = PLATFORM / "aws-isolation"
sys.path.insert(0, str(SOURCE))
import broker

loader = SourceFileLoader("isolation_install", str(SOURCE / "install"))
installer = module_from_spec(spec_from_loader(loader.name, loader))
loader.exec_module(installer)

NOW = 1_800_000_000
POLICY = broker.encoded(json.loads((SOURCE / "session-policy.json").read_text(encoding="ascii")))
ROOT_LINUX = sys.platform == "linux" and os.geteuid() == 0
API_ARN = "arn:aws:execute-api:us-east-1:018872551527:68tp2c1el7"
POST_ARN = f"{API_ARN}/$default/POST"
APPROVED_ROUTES = (
    "reports",
    "report-reads/list",
    "report-reads/download",
    "report-email/preferences",
    "photo-uploads/stage",
    "photo-uploads/check",
    "profile-photos/read",
    "notification-events",
)


def policy_decision(policy, action, resource):
    """Evaluate the unconditional IAM statement forms used in this fixture."""
    def matches(value, patterns):
        return any(fnmatchcase(value, pattern)
                   for pattern in ([patterns] if isinstance(patterns, str) else patterns))

    effects = set()
    for statement in json.loads(policy)["Statement"]:
        action_matches = (matches(action, statement["Action"]) if "Action" in statement
                          else not matches(action, statement["NotAction"]))
        resource_matches = (matches(resource, statement["Resource"]) if "Resource" in statement
                            else not matches(resource, statement["NotResource"]))
        if action_matches and resource_matches:
            effects.add(statement["Effect"])
    if "Deny" in effects:
        return "explicitDeny"
    return "allowed" if "Allow" in effects else "implicitDeny"


def session(remaining=3600, key="S"):
    return {
        "Version": 1,
        "AccessKeyId": "ASIA" + key * 16,
        "SecretAccessKey": "s" * 40,
        "SessionToken": "synthetic-token-for-offline-tests",
        "Expiration": datetime.fromtimestamp(NOW + remaining, timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
    }


class BrokerTests(unittest.TestCase):
    def setUp(self):
        source = session(key="I")
        self.metadata = Mock(side_effect=[b"synthetic-imdsv2-token", broker.encoded({
            **source, "Code": "Success", "Token": source["SessionToken"],
        }).encode("ascii")])

    def assume(self, change=None):
        def cli(args, **options):
            request = json.loads(args[args.index("--cli-input-json") + 1])
            name = request["RoleSessionName"]
            self.assertRegex(name, r"^dms-web-[a-f0-9]{32}$")
            self.assertEqual(request, {
                "RoleArn": "arn:aws:iam::018872551527:role/LabRole",
                "RoleSessionName": name, "DurationSeconds": 3600, "Policy": POLICY,
            })
            self.assertIn("https://sts.us-east-1.amazonaws.com", args)
            self.assertEqual(options["env"]["AWS_ACCESS_KEY_ID"], session(key="I")["AccessKeyId"])
            self.assertEqual(options["env"]["AWS_MAX_ATTEMPTS"], "1")
            self.assertLessEqual(options["timeout"], 14)
            response = {
                "Credentials": session(),
                "AssumedRoleUser": {
                    "Arn": f"arn:aws:sts::018872551527:assumed-role/LabRole/{name}",
                    "AssumedRoleId": f"AROAFIXTURE:{name}",
                },
            }
            if change:
                change(response)
            return SimpleNamespace(returncode=0, stdout=broker.encoded(response).encode("ascii"))

        self.cli = Mock(side_effect=cli)
        return broker.assume_role(POLICY, request=self.metadata, run=self.cli, clock=lambda: NOW)

    def test_mocked_imdsv2_and_sts(self):
        self.assertEqual(self.assume(), session())
        self.assertEqual(self.metadata.call_args_list[0].args, (
            "PUT", "/latest/api/token", {"X-aws-ec2-metadata-token-ttl-seconds": "60"},
        ))
        self.assertEqual(self.metadata.call_args_list[1].args, (
            "GET", "/latest/meta-data/iam/security-credentials/LabRole",
            {"X-aws-ec2-metadata-token": "synthetic-imdsv2-token"},
        ))

    def test_sts_cli_receives_inline_json_without_credentials_or_stdin_input(self):
        self.assertEqual(self.assume(), session())
        args, options = self.cli.call_args
        command, = args
        self.assertEqual(command.count("--cli-input-json"), 1)
        payload = command[-1]
        self.assertEqual(command[-2], "--cli-input-json")
        self.assertEqual(payload, broker.encoded(json.loads(payload)))
        self.assertNotIn("input", options)
        self.assertEqual(options["stdin"], subprocess.DEVNULL)
        self.assertTrue(options["capture_output"])
        for field, variable in (("AccessKeyId", "AWS_ACCESS_KEY_ID"),
                                ("SecretAccessKey", "AWS_SECRET_ACCESS_KEY"),
                                ("SessionToken", "AWS_SESSION_TOKEN")):
            value = session(key="I")[field]
            self.assertEqual(options["env"][variable], value)
            self.assertNotIn(value, " ".join(command))
        self.assertNotIn("synthetic-imdsv2-token", " ".join(command))

    def test_exact_policy_including_resource_grant_denies(self):
        cognito = [f"cognito-idp:{action}" for action in (
            "AdminAddUserToGroup", "AdminCreateUser", "AdminDisableUser", "AdminEnableUser",
            "AdminGetUser", "AdminListGroupsForUser", "ListUsers",
        )]
        actions = cognito + ["s3:GetObject", "s3:PutObject", "execute-api:Invoke"]
        pool = "arn:aws:cognito-idp:us-east-1:018872551527:userpool/us-east-1_YqvbMAMv9"
        prefix = "arn:aws:s3:::dms-app-storage/profile-photos/*"
        expected = {"Version": "2012-10-17", "Statement": [
            {"Effect": "Allow", "Action": cognito, "Resource": pool},
            {"Effect": "Allow", "Action": ["s3:GetObject", "s3:PutObject"], "Resource": prefix},
            {"Effect": "Allow", "Action": "execute-api:Invoke",
             "Resource": [f"{POST_ARN}/{route}" for route in APPROVED_ROUTES]},
            {"Effect": "Deny", "NotAction": actions, "Resource": "*"},
            {"Effect": "Deny", "Action": "cognito-idp:*", "NotResource": pool},
            {"Effect": "Deny", "Action": "s3:*", "NotResource": prefix},
            {"Effect": "Deny", "Action": "execute-api:*", "NotResource": f"{POST_ARN}/*"},
        ]}
        policies = {"source": POLICY}
        if ROOT == Path("/legacy-fixture"):
            packaged = Path("/host/.platform/aws-isolation/session-policy.json")
            policies["packaged"] = broker.encoded(json.loads(packaged.read_text(encoding="ascii")))
        for label, policy in policies.items():
            with self.subTest(policy=label):
                self.assertEqual(json.loads(policy), expected)
                self.assertLessEqual(len(policy), 2048)

    def test_api_route_decisions(self):
        for route in APPROVED_ROUTES:
            with self.subTest(route=route):
                self.assertEqual(policy_decision(POLICY, "execute-api:Invoke", f"{POST_ARN}/{route}"),
                                 "allowed")
        for route in ("other", "reports/other", "report-reads", "notification-events/"):
            with self.subTest(route=route):
                self.assertEqual(policy_decision(POLICY, "execute-api:Invoke", f"{POST_ARN}/{route}"),
                                 "implicitDeny")
        outside_scope = [
            f"{API_ARN}/$default/{method}/reports" for method in ("GET", "HEAD", "OPTIONS", "PUT", "DELETE")
        ] + [
            f"{API_ARN}/prod/POST/reports",
            f"{POST_ARN.replace('68tp2c1el7', 'anotherapi')}/reports",
            f"{POST_ARN.replace('018872551527', '111122223333')}/reports",
            f"{POST_ARN.replace('us-east-1', 'us-west-2')}/reports",
        ]
        for resource in outside_scope:
            with self.subTest(resource=resource):
                self.assertEqual(policy_decision(POLICY, "execute-api:Invoke", resource),
                                 "explicitDeny")

    def test_direct_service_decisions(self):
        denied = (
            ("sns:Publish", "arn:aws:sns:us-east-1:018872551527:dms-in-app-notification-events"),
            ("lambda:InvokeFunction", "arn:aws:lambda:us-east-1:018872551527:function:dms-in-app-notification-handler"),
            ("ssm:GetParameter", "arn:aws:ssm:us-east-1:018872551527:parameter/dms/production/database-url"),
            ("secretsmanager:GetSecretValue", "*"),
            ("kms:Decrypt", "*"),
            ("dynamodb:GetItem", "*"),
            ("sts:AssumeRole", "*"),
            ("execute-api:ManageConnections", f"{POST_ARN}/reports"),
            ("s3:GetObject", "arn:aws:s3:::dms-app-storage/task2/report-events/example"),
            ("s3:PutObject", "arn:aws:s3:::other-bucket/profile-photos/example"),
            ("s3:DeleteObject", "arn:aws:s3:::dms-app-storage/profile-photos/example"),
            ("cognito-idp:AdminGetUser", "arn:aws:cognito-idp:us-east-1:018872551527:userpool/us-east-1_other"),
        )
        for action, resource in denied:
            with self.subTest(action=action, resource=resource):
                self.assertEqual(policy_decision(POLICY, action, resource), "explicitDeny")
        for action in ("s3:GetObject", "s3:PutObject"):
            self.assertEqual(policy_decision(POLICY, action,
                                             "arn:aws:s3:::dms-app-storage/profile-photos/example"), "allowed")
        self.assertEqual(policy_decision(POLICY, "cognito-idp:AdminGetUser",
                                         "arn:aws:cognito-idp:us-east-1:018872551527:userpool/us-east-1_YqvbMAMv9"),
                         "allowed")

    def test_invalid_expiration(self):
        for value in (0, -1, 60, 4000, 86400):
            with self.subTest(remaining=value), self.assertRaises(broker.Rejected):
                self.setUp()
                self.assume(lambda result: result.update(Credentials=session(value)))
        self.assertEqual(broker.expiration(session()["Expiration"].replace("Z", "+00:00"), NOW), NOW + 3600)

    def test_malformed_sts_result(self):
        for change in (
            lambda result: result.clear(),
            lambda result: result.update(AssumedRoleUser={"Arn": "arn:aws:sts::other:wrong"}),
            lambda result: result["Credentials"].pop("SessionToken"),
            lambda result: result["Credentials"].update(AccessKeyId=session(key="I")["AccessKeyId"]),
            lambda result: result["Credentials"].update(SecretAccessKey="secret\nwith a newline"),
        ):
            with self.subTest(change=change), self.assertRaises(broker.Rejected):
                self.setUp()
                self.assume(change)
        with self.assertRaises(broker.Rejected):
            broker.parse_json(b'{"Credentials":{},"Credentials":{}}')

    def test_credential_process_validation_and_output(self):
        output = StringIO()
        with patch.object(broker, "app_user", return_value=SimpleNamespace(pw_gid=123)), \
                patch.object(broker, "load_policy", return_value=POLICY), \
                patch.object(broker, "credentials_for_app", return_value=session()), redirect_stdout(output):
            self.assertEqual(broker.main(["credential-process"]), 0)
        self.assertEqual(json.loads(output.getvalue()), session())
        self.assertEqual(broker.session_fields(session(), NOW), (session(), NOW + 3600))

    def test_failures_are_redacted(self):
        stdout, stderr = StringIO(), StringIO()
        with patch.object(broker, "app_user", side_effect=ValueError("synthetic-secret-in-exception")), \
                redirect_stdout(stdout), redirect_stderr(stderr):
            self.assertEqual(broker.main(["credential-process"]), 1)
        self.assertEqual(stdout.getvalue(), "")
        self.assertEqual(stderr.getvalue(), "DMS AWS isolation: restricted session unavailable.\n")

    def test_packet_probe_only_accepts_denial_or_unrouted_ipv6(self):
        with patch.object(broker.socket, "socket") as make_socket, redirect_stderr(StringIO()):
            send = make_socket.return_value.__enter__.return_value.sendto
            send.side_effect = OSError(errno.EPERM, "blocked")
            broker.verify_packet_filter(socket.AF_INET, broker.IMDS)
            send.assert_called_once_with(b"", (broker.IMDS, 80))
            send.side_effect = OSError(errno.ENETUNREACH, "no route")
            broker.verify_packet_filter(socket.AF_INET6, broker.IMDS6, optional_route=True)
            with self.assertRaises(OSError):
                broker.verify_packet_filter(socket.AF_INET, broker.IMDS)
            send.side_effect = None
            with self.assertRaises(broker.Rejected):
                broker.verify_packet_filter(socket.AF_INET, broker.IMDS)

    def test_invalid_readiness_content_fails_web_verification(self):
        user = SimpleNamespace(pw_uid=900, pw_gid=900)
        with patch.dict(os.environ, broker.EXPECTED_ENV, clear=True), (
            patch.object(broker, "app_user", return_value=user)
        ), patch.object(os, "geteuid", return_value=900, create=True), (
            patch.object(os, "getegid", return_value=900, create=True)
        ), patch.object(broker, "verify_platform_tree"), patch.object(broker, "trusted_directory"), (
            patch.object(broker, "read_protected", return_value=b"incomplete\n")
        ), patch.object(broker, "verify_packet_filter") as packet_filter:
            with self.assertRaises(broker.Rejected):
                broker.verify_web()
            packet_filter.assert_not_called()

    def test_units_and_credential_environment(self):
        dropin = (SOURCE / "90-dms-aws-isolation.conf").read_text(encoding="ascii")
        assigned = next(line for line in dropin.splitlines() if line.startswith("Environment="))
        self.assertEqual(dict(item.split("=", 1) for item in assigned.removeprefix("Environment=").split()), broker.EXPECTED_ENV)
        unset = {value for line in dropin.splitlines() if line.startswith("UnsetEnvironment=")
                 for value in line.removeprefix("UnsetEnvironment=").split()}
        self.assertLessEqual(broker.ALTERNATE_ENV, unset)
        for directive in (
            "Wants=dms-aws-credential-refresh.service dms-aws-credential-refresh.timer",
            "After=dms-aws-credential-refresh.service nginx.service", "ExecStartPre=+:", "activate-web", "verify-web",
            "NoNewPrivileges=yes", "CapabilityBoundingSet=", "AmbientCapabilities=", "Delegate=no",
            "IPAddressDeny=169.254.169.254/32", "IPAddressDeny=fd00:ec2::254/128",
            "/run/dbus/system_bus_socket", "/run/gssproxy.sock", "/run/gssproxy.default.sock", "/var/lib/amazon/ssm/ipc",
        ):
            self.assertIn(directive, dropin)
        self.assertNotRegex(dropin, r"(?m)^(Requires|BindsTo|PartOf)=")
        self.assertLess(dropin.index("/ready"), dropin.index("activate-web"))
        service = (SOURCE / "dms-aws-credential-refresh.service").read_text(encoding="ascii")
        self.assertNotIn("web.service", service)
        self.assertIn("Type=oneshot", service)
        self.assertIn("TimeoutStartSec=75s", service)
        self.assertEqual([line for line in service.splitlines() if line.startswith("ReadWritePaths=")],
                         ["ReadWritePaths=-/run/dms-aws-credentials"])
        self.assertIn("ExecStartPre=+:/usr/bin/python3 -I -B /etc/dms-aws-isolation/broker.py prepare-runtime", service)
        timer = (SOURCE / "dms-aws-credential-refresh.timer").read_text(encoding="ascii")
        self.assertIn("OnCalendar=*-*-* *:0/2:00 UTC", timer)
        self.assertIn("WantedBy=timers.target", timer)

    def test_both_predeploy_hooks_present(self):
        hooks = []
        for scope in ("hooks", "confighooks"):
            hook = PLATFORM / scope / "predeploy" / "00-dms-aws-isolation.sh"
            hooks.append(hook.read_text(encoding="ascii"))
            hook_text = hooks[-1]
            self.assertLess(hook_text.index("stop web.service"), hook_text.index('trusted "$installer" file'))
            self.assertLess(hook_text.index('trusted "$installer" file'), hook_text.index('exec /usr/bin/python3'))
            self.assertTrue((PLATFORM / scope / "prebuild" / "10-dms-https.sh").is_file())
            self.assertTrue((PLATFORM / scope / "postdeploy" / "10-dms-https-renewal.sh").is_file())
        self.assertEqual(*hooks)


class PersistentHostTests(unittest.TestCase):
    def unit(self, **overrides):
        settings = {
            "LoadState": "loaded",
            "NeedDaemonReload": "no",
            "DropInPaths": "/usr/lib/systemd/system/web.service.d/90-dms-aws-isolation.conf",
            "FragmentPath": "/etc/systemd/system/web.service",
            "NoNewPrivileges": "yes",
            "ExecStart": "{ path=/bin/sh ; argv[]=/bin/sh -c /etc/dms-aws-isolation/start-web ; ignore_errors=no ; }",
        }
        return settings | overrides

    def test_persistent_dropin_survives_replacement_of_eb_main_unit(self):
        expected = [("/bin/sh -c /etc/dms-aws-isolation/start-web",)]
        for path in ("/etc/systemd/system/web.service", "/run/systemd/system/web.service"):
            with patch.object(broker, "Path", PurePosixPath), \
                    patch.object(broker, "PERSISTENT_UNITS", PurePosixPath("/usr/lib/systemd/system")), \
                    patch.object(broker, "unit_properties", return_value=self.unit(FragmentPath=path)), \
                    patch.object(broker, "trusted_directory"), patch.object(broker, "read_protected"):
                broker.guarded_unit("web.service", "90-dms-aws-isolation.conf",
                                    {"NoNewPrivileges": "yes"}, {"ExecStart": expected})

    def test_missing_conflicting_or_ineffective_dropins_are_rejected(self):
        for overrides in (
            {"DropInPaths": ""},
            {"DropInPaths": "/etc/systemd/system/web.service.d/90-dms-aws-isolation.conf"},
            {"DropInPaths": self.unit()["DropInPaths"] + " /etc/systemd/system/web.service.d/99-override.conf"},
            {"NeedDaemonReload": "yes"},
            {"NoNewPrivileges": "no"},
            {"ExecStart": "{ path=/bin/sh ; argv[]=/bin/sh -c /etc/dms-aws-isolation/start-web ; ignore_errors=yes ; }"},
            {"ExecStart": "{ path=/bin/sh ; argv[]=/bin/sh -c node server.js ; ignore_errors=no ; }"},
            {"ExecStartPost": "{ path=/usr/bin/true ; argv[]=/usr/bin/true ; ignore_errors=no ; }"},
        ):
            with self.subTest(overrides=overrides), patch.object(broker, "Path", PurePosixPath), \
                    patch.object(broker, "PERSISTENT_UNITS", PurePosixPath("/usr/lib/systemd/system")), \
                    patch.object(broker, "unit_properties", return_value=self.unit(**overrides)), \
                    patch.object(broker, "trusted_directory"), patch.object(broker, "read_protected"), \
                    self.assertRaises(broker.Rejected):
                broker.guarded_unit("web.service", "90-dms-aws-isolation.conf", {"NoNewPrivileges": "yes"},
                                    {"ExecStart": [("/bin/sh -c /etc/dms-aws-isolation/start-web",)]})

    def test_proxy_verification_uses_only_the_protected_proxy_tree_and_checks_hashes(self):
        approved = b"reviewed config\n"
        manifest = broker.encoded({
            name: hashlib.sha256(approved).hexdigest() for name in broker.PROXY_FILES
        }).encode("ascii")
        directory = broker.CONFIG / "proxy"
        files = {directory / name: approved for name in broker.PROXY_FILES}
        files[directory / "sha256.json"] = manifest
        with patch.object(broker, "trusted_directory"), \
                patch.object(broker, "read_protected", side_effect=lambda path, *_: files[path]) as read:
            broker.verify_proxy_files()
            self.assertEqual({args.args[0] for args in read.call_args_list}, set(files))
            files[directory / "dms-http.conf"] = b"unsafe replacement\n"
            with self.assertRaises(broker.Rejected):
                broker.verify_proxy_files()

    def test_tls_selector_requires_separate_owner_approval(self):
        info = SimpleNamespace(st_mode=stat.S_IFLNK | 0o777, st_uid=0, st_gid=0)
        with patch.object(broker, "trusted_directory"), \
                patch.object(Path, "lstat", return_value=info), \
                patch.object(broker.os, "readlink", return_value="generation-12345678"), \
                patch.object(broker, "read_protected", side_effect=FileNotFoundError) as read:
            with self.assertRaises(FileNotFoundError):
                broker.verify_tls_inputs()
            read.assert_called_once_with(broker.HTTPS_CONFIG / "private/recovery-approved", 0o600, 0)

    def test_installed_file_metadata_fails_closed_for_unsafe_ownership_modes_and_links(self):
        expected = {"st_mode": stat.S_IFREG | 0o644, "st_uid": 0, "st_gid": 0, "st_nlink": 1}
        for damage in ({"st_uid": 123}, {"st_gid": 123}, {"st_mode": stat.S_IFREG | 0o664},
                       {"st_nlink": 2}, {"st_mode": stat.S_IFLNK | 0o644}):
            with self.subTest(damage=damage), self.assertRaises(installer.UnsafeInstallation):
                installer.trusted_file(SimpleNamespace(**(expected | damage)), Path("/root/file"))

    def test_proxy_reload_validates_first_and_propagates_validation_or_signal_failure(self):
        tested = [broker.NGINX, "-c", str(broker.CONFIG / "proxy/nginx.conf"), "-t"]
        signal = [*tested[:-1], "-s", "reload"]
        for failed, expected in ((tested, [tested]), (signal, [tested, signal]), (None, [tested, signal])):
            def run(argv, **_):
                if argv == failed:
                    raise subprocess.CalledProcessError(1, argv)
            with self.subTest(failed=failed), patch.object(broker.os, "geteuid", create=True, return_value=0), \
                    patch.object(broker, "read_protected", return_value=b"installed\n"), \
                    patch.object(broker, "verify_static_files"), \
                    patch.object(broker, "verify_nginx_unit"), patch.object(broker, "verify_nginx_master"), \
                    patch.object(broker, "verify_proxy_files"), patch.object(broker, "verify_tls_inputs"), \
                    patch.object(broker.subprocess, "run", side_effect=run) as command:
                if failed:
                    with self.assertRaises(subprocess.CalledProcessError):
                        broker.verify_nginx(reload=True)
                else:
                    broker.verify_nginx(reload=True)
                self.assertEqual([args.args[0] for args in command.call_args_list], expected)


class InstallerTests(unittest.TestCase):
    def test_https_prebuild_checks_verifier_ancestors_before_exec(self):
        prebuild = "prebuild/10-dms-https.sh"
        entrypoint = (PLATFORM / "hooks" / prebuild).read_text(encoding="ascii")
        self.assertEqual(entrypoint, (PLATFORM / "confighooks" / prebuild).read_text(encoding="ascii"))
        _, _, launcher = entrypoint.partition("<<'PY'\n")
        code = compile(launcher.removesuffix("PY\n"), prebuild, "exec")
        verifier = ROOT / ".platform/aws-isolation/install"

        def metadata(path):
            kind = stat.S_IFREG if path == verifier else stat.S_IFDIR
            mode = 0o775 if path == ROOT else 0o755
            return SimpleNamespace(st_mode=kind | mode, st_uid=0, st_gid=0, st_nlink=1)

        with patch.object(Path, "cwd", return_value=ROOT), (
            patch.object(Path, "lstat", autospec=True, side_effect=metadata)
        ), patch.object(os, "execv") as execv:
            with self.assertRaisesRegex(SystemExit, "unsafe platform verifier path"):
                exec(code, {})
            execv.assert_not_called()

    def test_privileged_source_metadata(self):
        path = Path("privileged")
        for overrides in ({}, {"st_uid": 1000}, {"st_gid": 1000}, {"st_nlink": 2},
                          {"st_mode": stat.S_IFLNK | 0o777}, {"st_mode": stat.S_IFREG | 0o664}):
            info = SimpleNamespace(**({"st_uid": 0, "st_gid": 0, "st_nlink": 1,
                                      "st_mode": stat.S_IFREG | 0o644} | overrides))
            with self.subTest(overrides=overrides):
                if overrides:
                    with self.assertRaises(installer.UnsafeInstallation):
                        installer.trusted_file(info, path)
                else:
                    installer.trusted_file(info, path)

    def test_active_web_is_stopped_independent_of_dropin(self):
        with patch.object(installer, "systemctl", side_effect=["active\n", None, "inactive\n"]) as systemctl:
            installer.stop_web()
        status = call("show", "--property=ActiveState", "--value", "web.service", capture=True)
        self.assertEqual(systemctl.call_args_list, [status, call("stop", "web.service"), status])

    def test_unsafe_tree_stops_web_before_touching_privileged_files(self):
        with (patch.object(installer.os, "umask"),
              patch.object(installer, "stop_web") as stop_web,
              patch.object(installer, "verify_platform", side_effect=installer.UnsafeInstallation),
              patch.object(installer, "ensure_directory") as ensure_directory,
              patch.object(installer, "publish") as publish):
            with self.assertRaises(installer.UnsafeInstallation):
                installer.install(Path("staging"))
        stop_web.assert_called_once_with()
        ensure_directory.assert_not_called()
        publish.assert_not_called()

    def test_closed_gate_order_and_failed_activation(self):
        dropins = Path("web.service.d")
        gate = dropins / installer.DROPIN
        ready = Path("state/ready")
        payload = [(gate, b"unit", 0o644), (ready.parent / "broker.py", b"broker", 0o644)]
        actions = Mock()
        with (patch.object(installer, "stop_web", actions.stop),
              patch.object(installer, "close_gate", actions.close_gate),
              patch.object(installer, "ensure_directory", actions.mkdir),
              patch.object(installer, "publish", actions.publish),
              patch.object(installer, "systemctl", actions.systemctl),
              patch.object(installer.subprocess, "run", actions.activate)):
            actions.systemctl.side_effect = [None, str(gate)]
            installer.install_locked(payload, dropins, ready)
            env = {"PATH": "/usr/sbin:/usr/bin:/sbin:/bin", "LANG": "C"}
            self.assertEqual(actions.mock_calls, [
                call.stop(), call.close_gate(ready), call.mkdir(dropins), call.publish(*payload[0]),
                call.systemctl("daemon-reload"),
                call.systemctl("show", "--property=DropInPaths", "--value", "web.service", capture=True),
                call.publish(*payload[1]), call.activate([str(ready.parent / "activate")], check=True, env=env),
                call.publish(ready, b"installed\n", 0o644),
            ])
            actions.reset_mock()
            actions.systemctl.side_effect = [None, str(gate)]
            actions.activate.side_effect = subprocess.CalledProcessError(1, "refresh")
            with self.assertRaises(subprocess.CalledProcessError):
                installer.install_locked(payload, dropins, ready)
            self.assertEqual(actions.mock_calls[-2:], [call.close_gate(ready), call.stop()])
            self.assertNotIn(call.publish(ready, b"installed\n", 0o644), actions.mock_calls)


@unittest.skipUnless(ROOT_LINUX, "Needs a root-owned Linux runtime and POSIX privileges")
class LinuxCacheTests(unittest.TestCase):
    def setUp(self):
        import pwd

        self.temp = tempfile.TemporaryDirectory(dir="/run")
        self.addCleanup(self.temp.cleanup)
        self.parent = Path(self.temp.name)
        self.parent.chmod(0o755)
        self.runtime = self.parent / "runtime"
        self.user = pwd.getpwnam("nobody")

    def refresh(self, assume=None, now=NOW, policy=POLICY):
        return broker.refresh(self.runtime, self.user.pw_gid, policy, assume=assume or (lambda _: session()),
                              clock=lambda: now, pause=lambda _: None)

    def test_atomic_replacement_and_owner_permissions(self):
        self.assertEqual(self.refresh(), "published")
        path = self.runtime / broker.CACHE_NAME
        old_inode = path.stat().st_ino
        for target, mode in ((path, 0o640), (self.runtime, 0o710)):
            info = target.stat()
            self.assertEqual((info.st_uid, info.st_gid, stat.S_IMODE(info.st_mode)), (0, self.user.pw_gid, mode))
        with path.open("rb") as previous:
            self.assertEqual(self.refresh(lambda _: session(remaining=6500, key="N"), NOW + 3001), "published")
            self.assertEqual(json.load(previous)["Credentials"], session())
        self.assertNotEqual(path.stat().st_ino, old_inode)
        self.assertEqual(broker.credentials_for_app(self.runtime, self.user.pw_gid, NOW + 3001, POLICY), session(6500, "N"))
        self.assertEqual({entry.name for entry in self.runtime.iterdir()}, {broker.CACHE_NAME, "refresh.lock"})

    def test_interrupted_runtime_setup_is_completed(self):
        self.runtime.mkdir(mode=0o700)
        broker.prepare_runtime(self.runtime, self.user.pw_gid)
        info = self.runtime.stat()
        self.assertEqual((info.st_uid, info.st_gid, stat.S_IMODE(info.st_mode)), (0, self.user.pw_gid, 0o710))

    def test_fresh_boot_runtime_cannot_use_previous_cache(self):
        self.refresh()
        self.runtime.rename(self.parent / "previous-boot")
        broker.prepare_runtime(self.runtime, self.user.pw_gid)
        with self.assertRaises(broker.Rejected):
            broker.credentials_for_app(self.runtime, self.user.pw_gid, NOW, POLICY)
        self.assertEqual(self.refresh(lambda _: session(key="N")), "published")
        self.assertEqual(broker.credentials_for_app(self.runtime, self.user.pw_gid, NOW, POLICY), session(key="N"))

    def test_web_group_can_read_but_cannot_write(self):
        self.refresh()
        path = self.runtime / broker.CACHE_NAME
        test = """
import pathlib, sys
p = pathlib.Path(sys.argv[1])
assert 'Credentials' in p.read_text()
for change in (lambda: p.open('wb'), p.unlink, lambda: (p.parent / 'other').touch()):
    try:
        change()
    except PermissionError:
        continue
    raise AssertionError('unprivileged write succeeded')
"""
        subprocess.run([sys.executable, "-I", "-B", "-c", test, str(path)], user=self.user.pw_uid,
                       group=self.user.pw_gid, extra_groups=[], check=True, timeout=5)

    def test_symlink_and_non_regular_paths_fail_closed(self):
        real = self.parent / "real"
        real.mkdir()
        self.runtime.symlink_to(real, target_is_directory=True)
        with self.assertRaises(broker.Rejected):
            self.refresh()
        self.runtime.unlink()
        self.refresh()
        path = self.runtime / broker.CACHE_NAME
        path.unlink()
        path.symlink_to(real / "does-not-exist")
        with self.assertRaises(OSError):
            self.refresh()
        path.unlink()
        os.mkfifo(path, mode=0o640)
        with self.assertRaises(broker.Rejected):
            self.refresh()

    def test_concurrent_refresh_does_not_assume_or_publish(self):
        import fcntl

        self.refresh()
        attempt = Mock(return_value=session())
        with (self.runtime / "refresh.lock").open("rb") as lock:
            fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
            with self.assertRaises(BlockingIOError):
                self.refresh(attempt, NOW + 3300)
        attempt.assert_not_called()

    def test_fresh_cache_skips_sts_and_failed_refresh_retains_valid_cache(self):
        self.refresh()
        failed = Mock(side_effect=broker.Rejected)
        self.assertEqual(self.refresh(failed, NOW + 1), "fresh")
        failed.assert_not_called()
        self.assertEqual(self.refresh(failed, NOW + 3300), "retained")
        self.assertEqual(failed.call_count, 3)
        self.assertEqual(broker.credentials_for_app(self.runtime, self.user.pw_gid, NOW + 3300, POLICY), session())

    def test_expired_and_wrong_policy_caches_cannot_satisfy_refresh(self):
        self.refresh()
        failed = Mock(side_effect=broker.Rejected)
        with self.assertRaises(broker.Rejected):
            self.refresh(failed, NOW + 3500, policy=POLICY + " ")
        with self.assertRaises(broker.Rejected):
            broker.credentials_for_app(self.runtime, self.user.pw_gid, NOW + 3500, POLICY + " ")
        with self.assertRaises(broker.Rejected):
            self.refresh(failed, NOW + 3600)
        with self.assertRaises(broker.Rejected):
            broker.credentials_for_app(self.runtime, self.user.pw_gid, NOW + 3600, POLICY)
        self.assertEqual(self.refresh(lambda _: session(7200, "N"), NOW + 3601), "published")
        self.assertEqual(broker.credentials_for_app(self.runtime, self.user.pw_gid, NOW + 3601, POLICY), session(7200, "N"))


@unittest.skipUnless(ROOT_LINUX and ROOT == Path("/legacy-fixture"), "Needs the root Amazon Linux 2023 package verification stage")
class LinuxPackageTests(unittest.TestCase):
    def setUp(self):
        import pwd

        self.temp = tempfile.TemporaryDirectory(dir="/run")
        self.addCleanup(self.temp.cleanup)
        self.fixture = Path(self.temp.name)
        self.staging = self.fixture / "staging"
        self.state = self.fixture / "state"
        self.units = self.fixture / "units"
        self.dropins = self.units / "web.service.d"
        self.dropin = self.dropins / installer.DROPIN
        self.ready = self.state / "ready"
        self.active = self.fixture / "active"
        self.failure = self.fixture / "failure"
        self.interrupt = self.fixture / "interrupt"
        self.log = self.fixture / "events"
        self.user = pwd.getpwnam("nobody")
        self.fixture.chmod(0o755)
        self.units.mkdir()
        shutil.copytree(PLATFORM, self.staging / ".platform")
        self.source = self.staging / ".platform/aws-isolation"
        stub = self.fixture / "systemctl"
        stub.write_text(f"""#!/bin/bash
set -eu
printf '%s\\n' "$*" >> {self.log}
case "$1 ${{2-}}" in
  'show --property=ActiveState')
    if [[ -f {self.active} ]]; then echo active; else echo inactive; fi ;;
  'show --property=DropInPaths')
    if [[ -f {self.dropin} ]]; then echo {self.dropin}; fi ;;
  'stop web.service') rm -f {self.active} ;;
  'daemon-reload ')
    if [[ -f {self.interrupt} ]]; then kill -KILL "$PPID"; fi ;;
  'start dms-aws-credential-refresh.service')
    [[ ! -e {self.ready} && -f {self.state / "broker.py"} && -f {self.dropin} ]]
    if [[ -f {self.failure} ]]; then exit 1; fi ;;
  'start web.service') exit 91 ;;
esac
""", encoding="ascii")
        stub.chmod(0o755)
        for path in (self.source / "install", self.source / "activate", *(
            (self.staging / ".platform").glob("*/predeploy/00-dms-aws-isolation.sh")
        )):
            source = path.read_text(encoding="ascii").replace("/usr/bin/systemctl", str(stub))
            if path.name == "install":
                source = source.replace("/etc/dms-aws-isolation", str(self.state))
                source = source.replace("/etc/systemd/system", str(self.units))
            path.write_text(source, encoding="ascii")

    def run_hook(self, scope="hooks", expect_success=True):
        hook = self.staging / ".platform" / scope / "predeploy/00-dms-aws-isolation.sh"
        result = subprocess.run(["/bin/bash", str(hook)], cwd=self.staging,
                                capture_output=True, text=True, timeout=10)
        self.assertEqual(result.returncode == 0, expect_success, result.stderr)
        return self.log.read_text(encoding="ascii").splitlines()

    def test_https_prebuild_validates_before_executing_either_installer(self):
        # Run the real hooks and verifier with a harmless HTTPS destination.
        https = self.staging / ".platform/https/install"
        installed = self.fixture / "https-installed"
        https.write_text(f'#!/bin/bash\ntouch "{installed}"\n', encoding="ascii")
        hooks = sorted((self.staging / ".platform").glob("*/prebuild/10-dms-https.sh"))
        self.assertEqual(len(hooks), 2)
        self.assertEqual(hooks[0].read_bytes(), hooks[1].read_bytes())

        def check(hook, success):
            installed.unlink(missing_ok=True)
            result = subprocess.run(["/bin/bash", str(hook)], cwd=self.staging,
                                    capture_output=True, text=True, timeout=10)
            self.assertEqual(result.returncode == 0, success, result.stderr)
            self.assertEqual(installed.exists(), success)
            self.assertFalse(self.ready.exists())
            self.assertFalse(self.log.exists())

        for hook in hooks:
            check(hook, True)
            self.source.chmod(0o775)
            check(hook, False)
            self.source.chmod(0o755)
            unsafe = self.staging / ".platform/nginx/conf.d/dms-https.conf"
            backup = self.fixture / "nginx.conf"
            unsafe.rename(backup)
            unsafe.symlink_to(backup)
            check(hook, False)
            unsafe.unlink()
            os.link(backup, unsafe)
            check(hook, False)
            backup.unlink()

    def test_promoted_tree_rejects_normalized_ownership_and_unsafe_hook(self):
        self.run_hook()
        current = self.fixture / "current"
        self.staging.rename(current)
        platform = current / ".platform"
        broker.verify_platform_tree(platform)
        hook = platform / "hooks/postdeploy/10-dms-https-renewal.sh"
        os.chown(hook, self.user.pw_uid, self.user.pw_gid)
        with self.assertRaises(broker.Rejected):
            broker.verify_platform_tree(platform)
        os.chown(hook, 0, 0)
        # Simulate an EB ownership change at the release root after promotion.
        os.chown(current, self.user.pw_uid, self.user.pw_gid)
        with self.assertRaises(broker.Rejected):
            broker.verify_platform_tree(platform)
        # Simulate rollback to a legacy release that still has writable hooks.
        current.rename(self.staging)
        shutil.copytree(PLATFORM, platform)
        (platform / "confighooks").chmod(0o775)
        with self.assertRaises(broker.Rejected):
            broker.verify_platform_tree(platform)

    def test_existing_dropin_does_not_prove_running_web_is_isolated(self):
        self.dropins.mkdir()
        self.dropin.touch()
        self.active.touch()
        events = self.run_hook()
        self.assertFalse(self.active.exists())
        self.assertLess(events.index("stop web.service"), events.index("daemon-reload"))
        self.assertNotIn("start web.service", events)
        self.assertTrue(self.ready.is_file())

    def test_configuration_hook_recovers_incomplete_installation(self):
        self.dropins.mkdir()
        self.dropin.write_bytes((self.source / installer.DROPIN).read_bytes())
        self.state.mkdir(mode=0o700)
        self.active.touch()
        self.failure.touch()
        self.run_hook("confighooks", expect_success=False)
        self.assertFalse(self.active.exists())
        self.assertFalse(self.ready.exists())
        self.assertTrue(self.dropin.is_file())
        self.failure.unlink()
        self.run_hook("confighooks")
        self.assertTrue(self.ready.is_file())

    def test_interrupted_installation_leaves_gate_closed_until_retry(self):
        self.active.touch()
        self.interrupt.touch()
        self.run_hook(expect_success=False)
        self.assertTrue(self.dropin.is_file())
        self.assertFalse(self.ready.exists())
        self.assertFalse((self.state / "broker.py").exists())
        self.assertFalse(self.active.exists())
        self.interrupt.unlink()
        self.run_hook("confighooks")
        self.assertTrue(self.ready.is_file())

    def test_failed_reactivation_closes_previously_open_gate(self):
        self.run_hook()
        self.active.touch()
        self.failure.touch()
        self.run_hook(expect_success=False)
        self.assertFalse(self.ready.exists())
        self.assertFalse(self.active.exists())

    def test_source_group_write_is_rejected_before_publication(self):
        self.active.touch()
        hook = self.staging / ".platform/confighooks/prebuild/10-dms-https.sh"
        hook.chmod(0o775)
        self.run_hook(expect_success=False)
        self.assertFalse(self.active.exists())
        self.assertFalse(self.state.exists())
        self.assertFalse(self.dropin.exists())

    def test_source_ownership_and_ancestor_write_are_rejected(self):
        os.chown(self.source, self.user.pw_uid, self.user.pw_gid)
        self.run_hook(expect_success=False)
        os.chown(self.source, 0, 0)
        self.staging.chmod(0o777)
        self.run_hook(expect_success=False)
        self.assertFalse(self.dropin.exists())

    def test_source_symlink_and_hardlink_are_rejected(self):
        target = self.source / "broker.py"
        original = self.fixture / "broker.py"
        target.rename(original)
        target.symlink_to(original)
        self.run_hook(expect_success=False)
        target.unlink()
        os.link(original, target)
        self.run_hook(expect_success=False)
        self.assertFalse(self.dropin.exists())

    def test_unsafe_install_lock_and_configuration_directory_are_rejected(self):
        self.state.mkdir(mode=0o775)
        self.state.chmod(0o775)
        self.run_hook(expect_success=False)
        self.state.chmod(0o755)
        os.chown(self.state, 0, self.user.pw_gid)
        self.run_hook(expect_success=False)
        os.chown(self.state, 0, 0)
        lock = self.state / "install.lock"
        other = self.fixture / "other"
        other.touch(mode=0o600)
        lock.symlink_to(other)
        self.run_hook(expect_success=False)
        lock.unlink()
        os.link(other, lock)
        self.run_hook(expect_success=False)
        lock.unlink()
        lock.touch(mode=0o666)
        lock.chmod(0o644)
        self.run_hook(expect_success=False)
        self.assertFalse(self.dropin.exists())

    def test_install_is_idempotent_and_protects_installed_paths(self):
        self.state.mkdir(mode=0o700)
        self.run_hook()
        info = self.state.stat()
        self.assertEqual((info.st_uid, info.st_gid, stat.S_IMODE(info.st_mode)), (0, 0, 0o755))
        policy = self.state / "session-policy.json"
        inode = policy.stat().st_ino
        self.run_hook()
        self.run_hook("confighooks")
        self.assertEqual(policy.stat().st_ino, inode)
        self.assertEqual(stat.S_IMODE(policy.stat().st_mode), 0o644)
        self.assertEqual(stat.S_IMODE((self.state / "install.lock").stat().st_mode), 0o600)
        broker.verify_platform_tree(self.staging / ".platform")
        subprocess.run(["/bin/bash", "-c", 'for f; do [[ ! -w "$f" ]] || exit 1; done', "bash",
                        str(self.staging), str(self.staging / ".platform"), str(self.source / "install"),
                        str(self.state), str(policy), str(self.dropins)],
                       user=self.user.pw_uid, group=self.user.pw_gid, extra_groups=[], check=True, timeout=5)

    def test_packaged_units_pass_systemd_verify(self):
        self.run_hook()
        web = self.units / "web.service"
        web.write_text("[Service]\nExecStart=/usr/bin/true\n", encoding="ascii")
        subprocess.run(["/usr/bin/systemd-analyze", "--recursive-errors=no", "verify", str(web),
                        str(self.units / "dms-aws-credential-refresh.service"),
                        str(self.units / "dms-aws-credential-refresh.timer")],
                       env={"PATH": "/usr/bin:/bin", "SYSTEMD_UNIT_PATH": f"{self.units}:"}, check=True, timeout=15)
        subprocess.run(["/usr/bin/systemd-analyze", "calendar", "*-*-* *:0/2:00 UTC"], check=True, timeout=10)


if __name__ == "__main__":
    unittest.main()
