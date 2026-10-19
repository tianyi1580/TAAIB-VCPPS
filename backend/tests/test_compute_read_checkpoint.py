import os
import tempfile
import unittest
from unittest import mock

import pandas as pd

from backend.app import compute_read_checkpoint as checkpoint
from backend.app.telemetry_adapter import query_sensor_telemetry_batched


class ComputeReadCheckpointTest(unittest.TestCase):
    def setUp(self):
        self._tmpdir = tempfile.TemporaryDirectory()
        self._env = mock.patch.dict(
            os.environ,
            {"RUN_COMPUTE_CHECKPOINT_ROOT": self._tmpdir.name},
            clear=False,
        )
        self._env.start()

    def tearDown(self):
        self._env.stop()
        self._tmpdir.cleanup()

    def test_fingerprint_changes_with_window_or_machines(self):
        left = checkpoint.read_fingerprint(
            window_start="2026-10-13T09:00:00+00:00",
            window_end="2026-10-13T11:00:00+00:00",
            machine_ids=["M1", "M2"],
            partition_hours=1.0,
        )
        right = checkpoint.read_fingerprint(
            window_start="2026-10-13T09:00:00+00:00",
            window_end="2026-10-13T11:00:00+00:00",
            machine_ids=["M2", "M1"],
            partition_hours=1.0,
        )
        other = checkpoint.read_fingerprint(
            window_start="2026-10-13T09:00:00+00:00",
            window_end="2026-10-13T12:00:00+00:00",
            machine_ids=["M1", "M2"],
            partition_hours=1.0,
        )
        self.assertEqual(left, right)
        self.assertNotEqual(left, other)

    def test_save_load_and_mismatch_clears(self):
        frame = pd.DataFrame({"time": ["2026-10-13T09:00:00+00:00"], "value": [1.0]})
        meta = checkpoint.save_completed_slice(
            "run-a",
            fingerprint="abc",
            slice_index=0,
            slice_start="2026-10-13T09:00:00+00:00",
            slice_end="2026-10-13T10:00:00+00:00",
            frame=frame,
            slice_count=2,
        )
        self.assertEqual(meta["next_slice_index"], 1)
        self.assertEqual(checkpoint.matching_resume_index("run-a", "abc"), 1)
        loaded = checkpoint.load_completed_frames("run-a", up_to_slice_index=1)
        self.assertEqual(len(loaded), 1)
        self.assertEqual(float(loaded[0]["value"].iloc[0]), 1.0)
        self.assertEqual(checkpoint.matching_resume_index("run-a", "other"), 0)
        self.assertIsNone(checkpoint.load_meta("run-a"))

    def test_batched_read_resumes_from_saved_slice(self):
        calls = []

        def fake_query(vcpps_id, **kwargs):
            calls.append((kwargs.get("time_window_start_utc"), kwargs.get("time_window_end_utc")))
            start = str(kwargs.get("time_window_start_utc") or "")
            frame = pd.DataFrame(
                {
                    "time": [start],
                    "machine": ["M1"],
                    "sensor": ["S1"],
                    "value": [float(len(calls))],
                }
            )
            return frame, {"detail": "ok", "rowCount": 1, "durationMs": 1, "schema": "taaib_tenant_test"}

        with mock.patch("backend.app.telemetry_adapter.telemetry_backend", return_value="timescale"):
            with mock.patch("backend.app.telemetry_adapter.query_sensor_telemetry", side_effect=fake_query):
                with mock.patch("backend.app.telemetry_adapter._partition_hours", return_value=1.0):
                    first, meta1 = query_sensor_telemetry_batched(
                        "plant-a",
                        tenant_hint="tenant",
                        time_window_start_utc="2026-10-13T09:00:00+00:00",
                        time_window_end_utc="2026-10-13T11:00:00+00:00",
                        machine_ids=["M1"],
                        run_id="run-resume",
                        enable_checkpoint=True,
                    )
                    self.assertEqual(meta1.get("detail"), "ok")
                    self.assertEqual(len(calls), 2)
                    self.assertEqual(int(meta1.get("nextSliceIndex") or 0), 2)

                    # Simulate failure after first partition: keep only slice 0 on disk.
                    checkpoint.save_completed_slice(
                        "run-resume",
                        fingerprint=str(meta1.get("readFingerprint")),
                        slice_index=0,
                        slice_start="2026-10-13T09:00:00+00:00",
                        slice_end="2026-10-13T10:00:00+00:00",
                        frame=pd.DataFrame(
                            {
                                "time": ["2026-10-13T09:00:00+00:00"],
                                "machine": ["M1"],
                                "sensor": ["S1"],
                                "value": [1.0],
                            }
                        ),
                        slice_count=2,
                    )
                    calls.clear()
                    second, meta2 = query_sensor_telemetry_batched(
                        "plant-a",
                        tenant_hint="tenant",
                        time_window_start_utc="2026-10-13T09:00:00+00:00",
                        time_window_end_utc="2026-10-13T11:00:00+00:00",
                        machine_ids=["M1"],
                        run_id="run-resume",
                        resume_from_slice_index=None,
                        enable_checkpoint=True,
                    )
        self.assertIsNotNone(first)
        self.assertIsNotNone(second)
        self.assertEqual(meta2.get("resumeFromSliceIndex"), 1)
        self.assertEqual(meta2.get("resumedSlices"), 1)
        self.assertEqual(len(calls), 1)
        self.assertEqual(calls[0][0], "2026-10-13T10:00:00+00:00")
        self.assertEqual(int(len(second)), 2)


if __name__ == "__main__":
    unittest.main()
