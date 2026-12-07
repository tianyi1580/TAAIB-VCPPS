import unittest
from datetime import datetime, timezone

from registry import InvalidTransition, MemoryStore, OverlayStore, check_transition


class TransitionTest(unittest.TestCase):
    def test_documented_lifecycle(self):
        for current, new in [
            ("registered", "parsing"), ("parsing", "parsed"), ("parsed", "indexing"), ("indexing", "indexed"),
            ("parsing", "failed"), ("indexing", "failed"), ("registered", "unsupported"),
            ("indexed", "superseded"), ("indexed", "retired"), ("failed", "registered"),
        ]:
            check_transition(current, new)

    def test_additions_for_crashes_and_returning_content(self):
        for current, new in [("indexing", "registered"), ("failed", "superseded"), ("superseded", "registered"), ("retired", "registered")]:
            check_transition(current, new)

    def test_skipping_states_is_rejected(self):
        for current, new in [("registered", "indexed"), ("indexed", "parsing"), ("superseded", "indexed"), ("unsupported", "parsing")]:
            with self.assertRaises(InvalidTransition):
                check_transition(current, new)


class OverlayStoreTest(unittest.TestCase):
    def setUp(self):
        self.base = MemoryStore()
        self.base.insert_document({
            "_id": "doc-1", "tenant_id": "t", "vcpps_id": "v", "submodel_id": "s", "id_short": "SOP",
            "status": "indexed", "registered_at": datetime(2026, 10, 1, tzinfo=timezone.utc),
        })
        self.overlay = OverlayStore(self.base)

    def test_writes_never_reach_the_base_store(self):
        self.overlay.update_document("doc-1", {"status": "retired"})
        self.overlay.insert_document({
            "_id": "doc-2", "tenant_id": "t", "vcpps_id": "v", "submodel_id": "s", "id_short": "SOP",
            "status": "registered", "registered_at": datetime(2026, 10, 2, tzinfo=timezone.utc),
        })
        self.assertEqual(self.base.get_document("doc-1")["status"], "indexed")
        self.assertIsNone(self.base.get_document("doc-2"))
        self.assertEqual(self.overlay.get_document("doc-1")["status"], "retired")

    def test_reads_merge_overlay_and_base(self):
        self.overlay.update_document("doc-1", {"status": "retired"})
        self.assertEqual([(d["_id"], d["status"]) for d in self.overlay.documents_for_vcpps("v")], [("doc-1", "retired")])
        self.assertEqual(self.overlay.open_versions_for_slot("t", "v", "s", "SOP"), [])


if __name__ == "__main__":
    unittest.main()
