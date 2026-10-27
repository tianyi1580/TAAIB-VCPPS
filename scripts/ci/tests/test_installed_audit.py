import importlib.util
from pathlib import Path
from types import SimpleNamespace

import pytest

SPEC = importlib.util.spec_from_file_location("installed_audit", Path(__file__).parents[1] / "audit_environment.py")
audit = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(audit)


def test_cpu_build_version_is_preserved_and_public_release_is_audited():
    package = SimpleNamespace(metadata={"Name": "Torch"}, version="2.14.1+cpu")
    assert audit.inventory([package]) == [
        {"name": "torch", "installed_version": "2.14.1+cpu", "advisory_version": "2.14.1"}]


def test_empty_or_skipped_audits_fail_instead_of_being_reported_clean():
    with pytest.raises(RuntimeError):
        audit.require_complete_report({"dependencies": []})
    with pytest.raises(RuntimeError):
        audit.require_complete_report({"dependencies": [{"name": "unknown", "skip_reason": "not found"}]})
    audit.require_complete_report({"dependencies": [{"name": "torch", "version": "2.14.1", "vulns": []}]})
