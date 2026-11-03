"""CP04 resilience: Timescale down after save keeps the setup and fails the job cleanly."""

from __future__ import annotations

import time
import unittest
from unittest import mock

from backend.app import run_jobs
from backend.app import telemetry_adapter


class Cp04TimescaleDownTests(unittest.TestCase):
    def setUp(self):
        run_jobs.reset_run_jobs_for_tests()

    def tearDown(self):
        run_jobs.reset_run_jobs_for_tests()

    def test_timescale_readiness_ok_when_not_configured(self):
        with mock.patch.dict("os.environ", {"TIMESCALE_HOST": "", "TIMESCALE_PASSWORD": ""}, clear=False):
            ok, detail = telemetry_adapter.timescale_readiness()
        self.assertTrue(ok)
        self.assertEqual(detail, "timescale_not_configured")

    def test_timescale_readiness_fails_when_connect_fails(self):
        with mock.patch.object(telemetry_adapter, "is_timescale_configured", return_value=True):
            with mock.patch.object(
                telemetry_adapter,
                "_get_timescale_connection",
                return_value=(None, "Timescale connect failed: connection refused"),
            ):
                ok, detail = telemetry_adapter.timescale_readiness()
        self.assertFalse(ok)
        self.assertIn("connection refused", detail.lower())

    def test_job_fails_cleanly_and_saved_session_remains(self):
        """NEG-style: save/enqueue succeeded; Timescale down during compute → failed job, setup kept."""
        store = run_jobs.job_store_for_tests()
        store.sessions["run-cp04-ts"] = {
            "run_id": "run-cp04-ts",
            "tenant": "demo",
            "vcpps": "VCPPS-20121a09-da1e-4bf6-9b2a-8486d2f6dea5-1791367718720",
            "stream": "live",
            "time_window": {"start_utc": "2026-10-13T09:45:00Z", "end_utc": "2026-10-13T13:45:00Z"},
        }

        def timescale_down(run_id, force_refresh=False):
            return None, "timescale_unavailable_after_save:Timescale connect failed: connection refused"

        # Force in-process executor so this NEG case still runs when other tests
        # leave RUN_COMPUTE_EXECUTOR=worker in the environment.
        with mock.patch.dict("os.environ", {"RUN_COMPUTE_EXECUTOR": "thread"}, clear=False):
            with mock.patch.object(run_jobs, "_compute_and_persist", timescale_down):
                started = run_jobs.start_run_compute("run-cp04-ts", force_refresh=True)
                self.assertEqual(started["status"], "queued")
                finished = None
                for _ in range(50):
                    finished = run_jobs.peek_run_compute("run-cp04-ts")
                    if finished and finished["status"] == "failed":
                        break
                    time.sleep(0.02)

        self.assertIsNotNone(finished)
        self.assertEqual(finished["status"], "failed")
        self.assertIn("timescale_unavailable_after_save", finished["detail"])
        session = store.sessions["run-cp04-ts"]
        self.assertEqual(session["vcpps"], "VCPPS-20121a09-da1e-4bf6-9b2a-8486d2f6dea5-1791367718720")
        self.assertEqual(session["run_compute_job"]["status"], "failed")


if __name__ == "__main__":
    unittest.main()
