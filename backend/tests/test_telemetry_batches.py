import unittest

from backend.app.telemetry_batches import chunk_ids, machine_id_predicate, machine_ids_from_context


class TelemetryBatchTest(unittest.TestCase):
    def test_chunks_keep_every_id(self):
        chunks = chunk_ids(["P10M1", "P10M1", " P10M2 ", "", "P10M3"], 2)
        self.assertEqual(chunks, [["P10M1", "P10M2"], ["P10M3"]])

    def test_machine_predicate_uses_placeholders(self):
        clause, params = machine_id_predicate(["P10M1", "P10M2"])
        self.assertEqual(clause, "machine_id IN (%s, %s)")
        self.assertEqual(params, ["P10M1", "P10M2"])

    def test_empty_selection_is_not_a_filter(self):
        clause, params = machine_id_predicate([])
        self.assertEqual(clause, "")
        self.assertEqual(params, [])
        self.assertEqual(machine_ids_from_context({}), [])

    def test_scope_keys_yield_machine_ids(self):
        ids = machine_ids_from_context(
            {"workflowScope": {"selectedMachineScopeKeys": ["P10::P10M1", "P10::P10M2"]}}
        )
        self.assertEqual(ids, ["P10M1", "P10M2"])

    def test_double_prefixed_scope_keys_still_yield_bare_ids(self):
        ids = machine_ids_from_context(
            {"workflowScope": {"selectedMachineScopeKeys": ["P10::P10::P10M1"]}}
        )
        self.assertEqual(ids, ["P10M1"])


if __name__ == "__main__":
    unittest.main()
