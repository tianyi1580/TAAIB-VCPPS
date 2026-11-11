import contextlib
import io
import json
import tempfile
import unittest
from pathlib import Path

from cli import main
from tests.fakes import SHELL, TENANT, VCPPS


class CliArgumentTest(unittest.TestCase):
    """Argument and scope errors are reported before any service is contacted."""

    @staticmethod
    def run_cli(*argv):
        stderr = io.StringIO()
        with contextlib.redirect_stderr(stderr):
            code = main(list(argv))
        return code, stderr.getvalue()

    def test_sync_without_a_source_is_a_configuration_error(self):
        code, message = self.run_cli("sync", "--tenant", TENANT, "--vcpps", VCPPS)
        self.assertEqual(code, 2)
        self.assertIn("--source", message)

    def test_approve_needs_the_approver(self):
        code, _ = self.run_cli("sync", "--tenant", TENANT, "--vcpps", VCPPS, "--source", ".", "--approve")
        self.assertEqual(code, 2)

    def test_preview_flags_are_only_for_dry_runs(self):
        for flag in ("--approx-tokens", "--offline"):
            code, _ = self.run_cli("sync", "--tenant", TENANT, "--vcpps", VCPPS, "--source", ".", flag)
            self.assertEqual(code, 2)

    def test_offline_dry_run_needs_no_service(self):
        with tempfile.TemporaryDirectory() as tmp:
            (Path(tmp) / "layout.dwg").write_bytes(b"AC1032 not a pdf")
            manifest = {"tenant_id": TENANT, "vcpps_id": VCPPS, "aas_shell_id": SHELL, "documents": [
                {"file": "layout.dwg", "submodel_kind": "machinery", "submodel_id": "sm-1",
                 "id_short": "Drawings", "doc_type": "Drawings"},
            ]}
            (Path(tmp) / "manifest.json").write_text(json.dumps(manifest), encoding="utf-8")
            stdout = io.StringIO()
            with contextlib.redirect_stdout(stdout):
                code, _ = self.run_cli("sync", "--tenant", TENANT, "--vcpps", VCPPS, "--source", tmp,
                                       "--dry-run", "--approx-tokens", "--offline")
        self.assertEqual(code, 0)
        self.assertIn('"unsupported": 1', stdout.getvalue())

    def test_runtime_plant_database_is_rejected_before_connection(self):
        from registry import MongoStore
        with self.assertRaisesRegex(ValueError, "outside vcpps"):
            MongoStore("mongodb://synthetic.invalid", "VCPPS")

    def test_batch_sync_does_not_require_index_administration(self):
        from unittest.mock import patch
        from registry import MemoryStore
        class WriterStore(MemoryStore):
            def __init__(self, *args):
                super().__init__()
            def ping(self):
                pass
            def ensure_indexes(self):
                raise PermissionError("Writer is not an index administrator")
        with tempfile.TemporaryDirectory() as tmp:
            (Path(tmp) / "manifest.json").write_text(json.dumps({
                "tenant_id": TENANT, "vcpps_id": VCPPS, "aas_shell_id": SHELL, "documents": []}))
            with patch("cli.MongoStore", WriterStore), patch("cli.EmbeddingsClient"), patch("cli.QdrantIndexer"), contextlib.redirect_stdout(io.StringIO()):
                code, message = self.run_cli("sync", "--tenant", TENANT, "--vcpps", VCPPS, "--source", tmp)
            self.assertEqual(code, 0, message)

    def test_fixture_for_another_vcpps_exits_with_3(self):
        with tempfile.TemporaryDirectory() as tmp:
            manifest = {"tenant_id": TENANT, "vcpps_id": "vcpps-other", "aas_shell_id": SHELL, "documents": []}
            (Path(tmp) / "manifest.json").write_text(json.dumps(manifest), encoding="utf-8")
            code, _ = self.run_cli("sync", "--tenant", TENANT, "--vcpps", VCPPS, "--source", tmp)
        self.assertEqual(code, 3)


if __name__ == "__main__":
    unittest.main()
