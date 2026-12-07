import json
import tempfile
import unittest
from pathlib import Path

from config import ConfigError
from source_fixture import ScopeError, load_fixture
from tests.fakes import MACHINERY, SHELL, TENANT, VCPPS


class FixtureSourceTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.folder = Path(self.tmp.name)
        (self.folder / "manual.pdf").write_bytes(b"%PDF-1.4 manual")
        self.entry = {
            "file": "manual.pdf", "submodel_kind": "machinery", "submodel_id": MACHINERY,
            "id_short": "OperatingManual", "doc_type": "OperatingManual",
            "meta": {"doc_title": "Filler FX-200 Operating Manual", "doc_version": "4.0", "tags": ["filler"]},
        }

    def tearDown(self):
        self.tmp.cleanup()

    def write_manifest(self, documents, **overrides):
        manifest = {"tenant_id": TENANT, "vcpps_id": VCPPS, "aas_shell_id": SHELL, "documents": documents, **overrides}
        (self.folder / "manifest.json").write_text(json.dumps(manifest), encoding="utf-8")

    def test_manifest_entries_become_source_documents(self):
        self.write_manifest([self.entry])
        document, = load_fixture(self.folder, TENANT, VCPPS)
        self.assertEqual((document.filename, document.mime_type, document.data), ("manual.pdf", "application/pdf", b"%PDF-1.4 manual"))
        self.assertEqual(document.slot, (MACHINERY, "OperatingManual"))
        self.assertEqual(document.basyx_meta["doc_version"], "4.0")
        self.assertIsNone(document.basyx_meta["vendor"])

    def test_manifest_for_another_vcpps_is_a_scope_error(self):
        self.write_manifest([self.entry], vcpps_id="vcpps-other")
        with self.assertRaises(ScopeError):
            load_fixture(self.folder, TENANT, VCPPS)

    def test_missing_fields_files_outside_the_folder_and_duplicate_slots_are_rejected(self):
        for documents in (
            [{k: v for k, v in self.entry.items() if k != "id_short"}],
            [dict(self.entry, file="../manual.pdf")],
            [self.entry, dict(self.entry)],
            [dict(self.entry, submodel_kind="warehouse")],
        ):
            self.write_manifest(documents)
            with self.assertRaises(ConfigError):
                load_fixture(self.folder, TENANT, VCPPS)


if __name__ == "__main__":
    unittest.main()
