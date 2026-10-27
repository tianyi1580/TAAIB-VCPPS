import importlib.util
from pathlib import Path
import sys

import pytest

SPEC = importlib.util.spec_from_file_location("credential_scan", Path(__file__).parents[2] / "security_scan.py")
scan = importlib.util.module_from_spec(SPEC)
sys.modules[SPEC.name] = scan
SPEC.loader.exec_module(scan)


@pytest.mark.parametrize("header", ["PRIVATE KEY", "ENCRYPTED PRIVATE KEY", "RSA PRIVATE KEY", "OPENSSH PRIVATE KEY", "PGP PRIVATE KEY BLOCK"])
def test_all_private_key_headers_in_fixture_and_binary_file(tmp_path, header):
    path = tmp_path / "tests" / "sample.pem"
    path.parent.mkdir()
    path.write_bytes(b"\0binary\n" + ("-----BEGIN " + header + "-----\n").encode())
    assert any(f.rule == "private-key" for f in scan.scan_file(path, tmp_path))


def test_large_extensionless_file_and_redacted_report(tmp_path):
    secret = "A9z" * 20
    path = tmp_path / "configuration"
    path.write_text("x" * (3 * 1024 * 1024) + '\nAPI_KEY="' + secret + '"\n')
    result = scan.scan_file(path, tmp_path)
    assert result and result[0].line == 2
    assert secret not in repr(result)


def test_fixture_tokens_are_not_exempt(tmp_path):
    path = tmp_path / "test_payload.json"
    path.write_text('"api_key": "' + "Ab3Z" * 12 + '"')
    assert scan.scan_file(path, tmp_path)


def test_environment_and_explicit_synthetic_values_are_not_secrets(tmp_path):
    path = tmp_path / ".env.example"
    path.write_text('API_KEY=${SERVER_KEY}\nPASSWORD="synthetic-password"\n')
    assert scan.scan_file(path, tmp_path) == []


def test_baseline_is_bound_to_path_rule_and_value(tmp_path):
    import json
    import subprocess
    subprocess.run(["git", "init", "-q", str(tmp_path)], check=True)
    path = tmp_path / "settings.env"
    path.write_text("PASSWORD=" + "A1b2C3d4" * 4)
    finding = scan.scan_file(path, tmp_path)[0]
    baseline = tmp_path / "baseline.json"
    baseline.write_text(json.dumps({"findings": [scan.asdict(finding)]}))
    assert not scan.check(tmp_path, baseline)[0]
    path.write_text(path.read_text() + "\n" + path.read_text())
    assert len(scan.check(tmp_path, baseline)[0]) == 1
    path.write_text("PASSWORD=" + "Z9y8X7w6" * 4)
    assert scan.check(tmp_path, baseline)[0]


def test_changing_private_key_body_is_not_hidden_by_same_header(tmp_path):
    path = tmp_path / "server.key"
    prefix, suffix = "-----BEGIN " + "PRIVATE KEY-----\n", "\n-----END PRIVATE KEY-----"
    path.write_text(prefix + "old-body" + suffix)
    old = scan.scan_file(path, tmp_path)[0]
    path.write_text(prefix + "new-body" + suffix)
    assert scan.scan_file(path, tmp_path)[0].fingerprint != old.fingerprint
