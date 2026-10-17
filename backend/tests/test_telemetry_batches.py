import unittest

from backend.app.telemetry_batches import (
    AuthorizedReadCache,
    QueryCancelled,
    authorized_cache_key,
    chunk_ids,
    closed_time_window,
    machine_id_predicate,
    machine_ids_from_context,
    raise_if_cancelled,
    refuse_unbounded_analytical_read,
    signal_id_predicate,
    time_partitions,
)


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

    def test_signal_predicate_uses_placeholders_twice(self):
        clause, params = signal_id_predicate(["P10M1S4", "P10M1A1"])
        self.assertEqual(clause, "(sensor_id IN (%s, %s) OR actuator_id IN (%s, %s))")
        self.assertEqual(params, ["P10M1S4", "P10M1A1", "P10M1S4", "P10M1A1"])

    def test_empty_signal_list_is_not_a_filter(self):
        clause, params = signal_id_predicate([])
        self.assertEqual(clause, "")
        self.assertEqual(params, [])

    def test_closed_window_needs_both_ends(self):
        self.assertFalse(closed_time_window("", "2026-10-13T15:45:00+02:00"))
        self.assertTrue(closed_time_window("2026-10-13T11:45:00+02:00", "2026-10-13T15:45:00+02:00"))

    def test_time_partitions_cover_the_window_without_gaps(self):
        slices = time_partitions("2026-10-13T11:45:00+02:00", "2026-10-13T15:45:00+02:00", hours=1)
        self.assertEqual(len(slices), 4)
        self.assertEqual(slices[0][0], "2026-10-13T09:45:00+00:00")
        self.assertEqual(slices[-1][1], "2026-10-13T13:45:00+00:00")
        for index in range(1, len(slices)):
            self.assertEqual(slices[index - 1][1], slices[index][0])

    def test_cache_key_isolates_tenant_and_purpose(self):
        left = authorized_cache_key(
            tenant_schema="taaib_tenant_6ac61f6b",
            vcpps_id="plant-a",
            purpose="window_count",
            start_utc="a",
            end_utc="b",
        )
        right = authorized_cache_key(
            tenant_schema="taaib_tenant_aaaaaaaa",
            vcpps_id="plant-a",
            purpose="window_count",
            start_utc="a",
            end_utc="b",
        )
        self.assertNotEqual(left, right)
        cache = AuthorizedReadCache()
        cache.put(left, 12)
        self.assertEqual(cache.get(left, 30), 12)
        self.assertIsNone(cache.get(right, 30))

    def test_cancel_raises_between_partitions(self):
        with self.assertRaises(QueryCancelled):
            raise_if_cancelled(lambda: True)
        raise_if_cancelled(lambda: False)

    def test_batched_read_refuses_an_open_window(self):
        self.assertEqual(refuse_unbounded_analytical_read(None, None), "unbounded_window_refused")
        self.assertIsNone(
            refuse_unbounded_analytical_read("2026-10-13T11:45:00+02:00", "2026-10-13T15:45:00+02:00")
        )


if __name__ == "__main__":
    unittest.main()
