import unittest

import pandas as pd

from backend.app.forecast_window import history_frame_for_window, history_points_for_window, trim_phased_forecast_points


class ForecastWindowTests(unittest.TestCase):
    def test_history_keeps_the_selected_window_not_the_last_24_buckets(self):
        start = pd.Timestamp("2026-10-14T09:29:00Z")
        end = pd.Timestamp("2026-10-14T13:29:00Z")
        stamps = pd.date_range(start - pd.Timedelta(hours=2), end, freq="5min", tz="UTC")
        frame = pd.DataFrame({"bucket_start_utc": stamps, "throughput_model_target": range(len(stamps))})

        windowed = history_frame_for_window(frame, "bucket_start_utc", start, end)

        self.assertGreater(len(windowed), 24)
        self.assertEqual(pd.to_datetime(windowed["bucket_start_utc"].iloc[0], utc=True), start)
        self.assertEqual(pd.to_datetime(windowed["bucket_start_utc"].iloc[-1], utc=True), end)

    def test_horizon_limit_does_not_drop_history_inside_the_window(self):
        history = [
            {"phase": "history_actual", "timestampUtc": f"2026-10-14T09:{index:02d}:00Z", "actual": index}
            for index in range(40)
        ]
        future = [
            {"phase": "forecast_future", "timestampUtc": f"2026-10-14T14:{index:02d}:00Z", "predicted": index}
            for index in range(12)
        ]

        kept_history, kept_future, _points = trim_phased_forecast_points(history + future, 8)

        self.assertEqual(len(kept_history), 40)
        self.assertEqual(len(kept_future), 8)

    def test_history_points_cover_the_window_and_have_no_future_line(self):
        start = pd.Timestamp("2026-10-14T09:29:00Z")
        end = pd.Timestamp("2026-10-14T13:29:00Z")
        stamps = pd.date_range(start, end, freq="5min", tz="UTC")
        frame = pd.DataFrame({"bucket_start_utc": stamps, "throughput_model_target": range(len(stamps))})

        points = history_points_for_window(frame, "bucket_start_utc", "throughput_model_target", start, end)

        self.assertGreater(len(points), 24)
        self.assertTrue(all(item["phase"] == "history_actual" for item in points))
        self.assertTrue(all(item["predicted"] is None for item in points))
        self.assertEqual(pd.Timestamp(points[0]["timestampUtc"]), start)
        self.assertEqual(pd.Timestamp(points[-1]["timestampUtc"]), end)


if __name__ == "__main__":
    unittest.main()
