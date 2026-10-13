import unittest

from backend.app.telemetry_source import source_fields_for_backend


class TelemetrySourceLabelTest(unittest.TestCase):
    def test_timescale_is_named_timescale(self):
        self.assertEqual(source_fields_for_backend("timescale"), ("live_timescale", "Timescale"))

    def test_influx_is_named_only_when_it_is_the_backend(self):
        self.assertEqual(source_fields_for_backend("influx"), ("live_influx", "Influx"))

    def test_missing_backend_is_not_labeled_influx(self):
        self.assertEqual(source_fields_for_backend("none"), ("fallback", "unavailable"))
        self.assertEqual(source_fields_for_backend(""), ("fallback", "unavailable"))


if __name__ == "__main__":
    unittest.main()
