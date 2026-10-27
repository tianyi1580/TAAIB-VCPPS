import unittest
from unittest.mock import patch

from backend.app import run_compute_worker
from backend.app import run_jobs


class RunComputeWorkerTests(unittest.TestCase):
    def setUp(self):
        # run_loop sets the executor mode; restore it before other test classes run.
        environment = patch.dict("os.environ")
        environment.start()
        self.addCleanup(environment.stop)
        run_jobs.reset_run_jobs_for_tests()

    def tearDown(self):
        run_jobs.reset_run_jobs_for_tests()

    def test_run_once_claims_and_executes(self):
        calls = {"execute": []}

        def claim(_worker_id):
            return {"run_id": "run-1", "run_compute_job": {"status": "running"}}

        def execute(run_id):
            calls["execute"].append(run_id)

        self.assertTrue(
            run_compute_worker.run_once(
                worker_id="worker-test",
                claim_fn=claim,
                execute_fn=execute,
            )
        )
        self.assertEqual(calls["execute"], ["run-1"])

    def test_run_once_idle_when_queue_empty(self):
        calls = {"execute": 0}

        def claim(_worker_id):
            return None

        def execute(_run_id):
            calls["execute"] += 1

        self.assertFalse(
            run_compute_worker.run_once(
                worker_id="worker-test",
                claim_fn=claim,
                execute_fn=execute,
            )
        )
        self.assertEqual(calls["execute"], 0)

    def test_run_loop_stops_after_max_iterations(self):
        sleeps = []
        claims = {"n": 0}

        def claim(_worker_id):
            claims["n"] += 1
            return None

        run_compute_worker.run_loop(
            worker_id="worker-test",
            poll_seconds=0.01,
            max_iterations=3,
            claim_fn=claim,
            execute_fn=lambda _rid: None,
            sleep_fn=sleeps.append,
        )
        self.assertEqual(claims["n"], 3)
        self.assertEqual(sleeps, [0.01, 0.01, 0.01])

    def test_enqueue_then_worker_execute_completes(self):
        """PR A+B path: ws-a enqueues; worker execute finishes the job."""
        store = run_jobs.job_store_for_tests()
        store.sessions["run-w"] = {"run_id": "run-w"}

        def done(run_id, force_refresh=False):
            return {"kpis": []}, "ok"

        with patch.dict("os.environ", {"RUN_COMPUTE_EXECUTOR": "worker"}):
            with patch.object(run_jobs, "_compute_and_persist", done):
                started = run_jobs.start_run_compute("run-w", force_refresh=True)
                self.assertEqual(started["status"], "queued")

                def claim(_worker_id):
                    job = store.sessions["run-w"]["run_compute_job"]
                    if job.get("status") != "queued":
                        return None
                    job["status"] = "running"
                    job["claimed_by"] = "worker-test"
                    job["process_token"] = "worker-test"
                    return {"run_id": "run-w", "run_compute_job": dict(job)}

                self.assertTrue(
                    run_compute_worker.run_once(
                        worker_id="worker-test",
                        claim_fn=claim,
                        execute_fn=run_jobs.execute_run_compute,
                    )
                )
                finished = run_jobs.peek_run_compute("run-w")
        self.assertEqual(finished["status"], "completed")

    def test_worker_bind_token_keeps_claimed_job_from_restart_fail(self):
        """Claimed job must not be marked 'server restarted' during stage notes."""
        store = run_jobs.job_store_for_tests()
        store.sessions["run-claim"] = {
            "run_id": "run-claim",
            "run_compute_job": {
                "status": "running",
                "stage": "queued",
                "process_token": "worker-test",
                "claimed_by": "worker-test",
                "force_refresh": True,
                "idempotency_key": "run-claim",
            },
        }
        run_compute_worker._bind_worker_process_token("worker-test")
        with run_jobs._lock:
            run_jobs._jobs["run-claim"] = dict(store.sessions["run-claim"]["run_compute_job"])
            run_jobs._recovered = False
        run_jobs.note_run_stage("run-claim", "reading")
        peek = run_jobs.peek_run_compute("run-claim")
        self.assertEqual(peek["status"], "running")
        self.assertEqual(peek["stage"], "reading")
        self.assertNotIn("restarted", str(peek.get("detail") or "").lower())


if __name__ == "__main__":
    unittest.main()
