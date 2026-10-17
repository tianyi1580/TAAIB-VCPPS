import unittest

from backend.app.telemetry_source import (
    build_telemetry_access_inventory,
    influx_event_tables_allowed,
    source_fields_for_backend,
)


class TelemetrySourceLabelTest(unittest.TestCase):
    def test_timescale_is_named_timescale(self):
        self.assertEqual(source_fields_for_backend("timescale"), ("live_timescale", "Timescale"))

    def test_influx_is_named_only_when_it_is_the_backend(self):
        self.assertEqual(source_fields_for_backend("influx"), ("live_influx", "Influx"))

    def test_inventory_keeps_the_window_and_skips_influx_events(self):
        inventory = build_telemetry_access_inventory(
            backend="timescale",
            timescale_configured=True,
            influx_configured=True,
        )
        self.assertEqual(inventory["backend"], "timescale")
        self.assertEqual(inventory["influxEventTables"], "skipped")
        self.assertIn("selected time window", inventory["analyticalDataset"])
        modules = [item["module"] for item in inventory["paths"]]
        self.assertIn("run compute / spark materializer", modules)
        self.assertEqual(len(inventory["gatewayTimeouts"]), 2)
        self.assertIn("scl07", inventory["boundedQuery"])
        self.assertIn("A-G03", inventory["boundedQuery"]["models"])

    def test_timescale_run_does_not_read_influx_event_tables(self):
        self.assertFalse(influx_event_tables_allowed(True))
        self.assertTrue(influx_event_tables_allowed(False))

    def test_missing_backend_is_not_labeled_influx(self):
        self.assertEqual(source_fields_for_backend("none"), ("fallback", "unavailable"))
        self.assertEqual(source_fields_for_backend(""), ("fallback", "unavailable"))


if __name__ == "__main__":
    unittest.main()
