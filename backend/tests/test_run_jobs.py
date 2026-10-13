import threading
import time
import unittest
from unittest.mock import patch

from backend.app import run_jobs


class RunJobTests(unittest.TestCase):
    def tearDown(self):
        run_jobs.reset_run_jobs_for_tests()

    def test_background_job_completes_and_second_start_joins_it(self):
        started = threading.Event()
        release = threading.Event()
        calls = {"n": 0}

        def slow(run_id, force_refresh=False):
            calls["n"] += 1
            started.set()
            self.assertTrue(release.wait(2))
            return {"kpis": []}, "ok"

        with patch.object(run_jobs, "_compute_and_persist", slow):
            first = run_jobs.start_run_compute("run-b", force_refresh=True)
            self.assertEqual(first["status"], "queued")
            self.assertTrue(started.wait(2))
            second = run_jobs.peek_run_compute("run-b")
            self.assertEqual(second["status"], "running")
            again = run_jobs.start_run_compute("run-b", force_refresh=True)
            self.assertEqual(again["status"], "running")
            self.assertEqual(calls["n"], 1)
            release.set()
            finished = None
            for _ in range(50):
                finished = run_jobs.peek_run_compute("run-b")
                if finished and finished["status"] == "completed":
                    break
                time.sleep(0.02)
        self.assertIsNotNone(finished)
        self.assertEqual(finished["status"], "completed")
        self.assertEqual(finished["detail"], "ok")
        self.assertEqual(calls["n"], 1)


if __name__ == "__main__":
    unittest.main()
