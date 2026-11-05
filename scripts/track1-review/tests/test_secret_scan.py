"""Credential detection must be useful in fixtures and safe in CI logs."""
import importlib.util
from pathlib import Path

spec=importlib.util.spec_from_file_location('track1_secret_scan',Path(__file__).resolve().parents[2]/'security_scan.py')
scan=importlib.util.module_from_spec(spec)
spec.loader.exec_module(scan)


def test_scan_redacts_values_even_inside_test_fixtures(tmp_path):
    folder=tmp_path/'tests'
    folder.mkdir()
    target=folder/'test_config.py'
    secret='aB9' * 12
    target.write_text('API_TOKEN="'+secret+'"\n')
    findings=scan.scan_file(target)
    assert findings and all(secret not in item for item in findings)
    assert 'Literal credential assignment' in findings[0]


def test_function_calls_and_server_side_interpolation_are_not_literals(tmp_path):
    target=tmp_path/'config.py'
    target.write_text('api_key = _session_api_key()\nAPI_TOKEN=${SERVER_SIDE_TOKEN}\n')
    assert scan.scan_file(target)==[]
