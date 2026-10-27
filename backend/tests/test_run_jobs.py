import threading
import time
import unittest
from unittest.mock import patch

from backend.app import run_jobs


class RunJobTests(unittest.TestCase):
    def setUp(self):
        run_jobs.reset_run_jobs_for_tests()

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

    def test_restart_keeps_the_failure_on_the_saved_run(self):
        store = run_jobs.job_store_for_tests()
        store.sessions["run-r"] = {
            "run_id": "run-r",
            "run_compute_job": {
                "status": "running",
                "detail": "",
                "process_token": "previous-process",
                "idempotency_key": "run-r",
            },
        }
        failed = run_jobs.peek_run_compute("run-r")
        self.assertIsNotNone(failed)
        self.assertEqual(failed["status"], "failed")
        self.assertIn("restarted", failed["detail"].lower())
        with run_jobs._lock:
            run_jobs._jobs.clear()
        again = run_jobs.peek_run_compute("run-r")
        self.assertEqual(again["status"], "failed")
        self.assertEqual(store.sessions["run-r"]["run_compute_job"]["status"], "failed")

    def test_retry_uses_the_same_saved_run(self):
        store = run_jobs.job_store_for_tests()
        store.sessions["run-r"] = {
            "run_id": "run-r",
            "run_compute_job": {
                "status": "failed",
                "detail": run_jobs.PROCESS_RESTART_DETAIL,
                "process_token": "previous-process",
                "idempotency_key": "run-r",
            },
        }

        def done(run_id, force_refresh=False):
            return {"kpis": [{"id": "throughput"}]}, "ok"

        with patch.object(run_jobs, "_compute_and_persist", done):
            started = run_jobs.start_run_compute("run-r", force_refresh=True)
            self.assertEqual(started["status"], "queued")
            finished = None
            for _ in range(50):
                finished = run_jobs.peek_run_compute("run-r")
                if finished and finished["status"] == "completed":
                    break
                time.sleep(0.02)
        self.assertIsNotNone(finished)
        self.assertEqual(finished["status"], "completed")
        self.assertEqual(store.sessions["run-r"]["run_compute_job"]["idempotency_key"], "run-r")

    def test_stage_moves_from_queued_to_reading_to_scoring(self):
        store = run_jobs.job_store_for_tests()
        store.sessions["run-s"] = {"run_id": "run-s"}
        started_read = threading.Event()
        release = threading.Event()
        seen = []

        def slow(run_id, force_refresh=False):
            seen.append(run_jobs.peek_run_compute(run_id)["stage"])
            run_jobs.note_run_stage(run_id, "reading")
            seen.append(run_jobs.peek_run_compute(run_id)["stage"])
            run_jobs.note_run_stage(run_id, "scoring")
            seen.append(run_jobs.peek_run_compute(run_id)["stage"])
            run_jobs.note_run_stage(run_id, "percent")
            started_read.set()
            self.assertTrue(release.wait(2))
            return {"kpis": []}, "ok"

        with patch.object(run_jobs, "_compute_and_persist", slow):
            first = run_jobs.start_run_compute("run-s", force_refresh=True)
            self.assertEqual(first["status"], "queued")
            self.assertEqual(first["stage"], "queued")
            self.assertTrue(started_read.wait(2))
            while_scoring = run_jobs.peek_run_compute("run-s")
            release.set()
            finished = None
            for _ in range(50):
                finished = run_jobs.peek_run_compute("run-s")
                if finished and finished["status"] == "completed":
                    break
                time.sleep(0.02)
        self.assertEqual(seen, ["queued", "reading", "scoring"])
        self.assertEqual(while_scoring["stage"], "scoring")
        self.assertEqual(finished["status"], "completed")
        run_jobs.note_run_stage("run-s", "reading")
        self.assertEqual(run_jobs.peek_run_compute("run-s")["stage"], "scoring")
        self.assertEqual(store.sessions["run-s"]["run_compute_job"]["stage"], "scoring")

    def test_partial_cards_stay_while_scoring_and_drop_when_the_job_ends(self):
        store = run_jobs.job_store_for_tests()
        store.sessions["run-p"] = {"run_id": "run-p"}
        started = threading.Event()
        release = threading.Event()

        def slow(run_id, force_refresh=False):
            run_jobs.note_run_partial(run_id, {
                "kpis": [{"id": "throughput", "value": 234.67}],
                "zoneStatus": [{"zoneId": "P1"}],
            })
            started.set()
            self.assertTrue(release.wait(2))
            return {"kpis": [{"id": "throughput", "value": 234.67}]}, "ok"

        with patch.object(run_jobs, "_compute_and_persist", slow):
            run_jobs.start_run_compute("run-p", force_refresh=True)
            self.assertTrue(started.wait(2))
            while_scoring = run_jobs.peek_run_compute("run-p")
            release.set()
            finished = None
            for _ in range(50):
                finished = run_jobs.peek_run_compute("run-p")
                if finished and finished["status"] == "completed":
                    break
                time.sleep(0.02)
        self.assertEqual(while_scoring["status"], "running")
        self.assertEqual(while_scoring["partial_payload"]["kpis"][0]["value"], 234.67)
        self.assertEqual(while_scoring["partial_payload"]["zoneStatus"][0]["zoneId"], "P1")
        self.assertEqual(finished["status"], "completed")
        self.assertNotIn("partial_payload", finished)
        self.assertNotIn("partial_payload", store.sessions["run-p"]["run_compute_job"])
        run_jobs.note_run_partial("run-p", {"kpis": [{"id": "throughput"}]})
        self.assertNotIn("partial_payload", run_jobs.peek_run_compute("run-p"))

    def test_second_run_stays_queued_until_first_compute_slot_frees(self):
        """CP03: one heavy compute at a time; other runs wait queued."""
        store = run_jobs.job_store_for_tests()
        store.sessions["run-a"] = {"run_id": "run-a"}
        store.sessions["run-b"] = {"run_id": "run-b"}
        first_started = threading.Event()
        release_first = threading.Event()
        second_started = threading.Event()
        order = []

        def slow(run_id, force_refresh=False):
            order.append(run_id)
            if run_id == "run-a":
                first_started.set()
                self.assertTrue(release_first.wait(2))
            else:
                second_started.set()
            return {"kpis": []}, "ok"

        with patch.object(run_jobs, "_compute_and_persist", slow):
            run_jobs.start_run_compute("run-a", force_refresh=True)
            self.assertTrue(first_started.wait(2))
            run_jobs.start_run_compute("run-b", force_refresh=True)
            # Second job is accepted but must not enter compute while A holds the slot.
            time.sleep(0.05)
            peek_b = run_jobs.peek_run_compute("run-b")
            self.assertEqual(peek_b["status"], "queued")
            self.assertFalse(second_started.is_set())
            release_first.set()
            self.assertTrue(second_started.wait(2))
            finished_b = None
            for _ in range(50):
                finished_b = run_jobs.peek_run_compute("run-b")
                if finished_b and finished_b["status"] == "completed":
                    break
                time.sleep(0.02)
        self.assertEqual(order, ["run-a", "run-b"])
        self.assertEqual(finished_b["status"], "completed")

    def test_forecast_history_keeps_the_cards_already_ready(self):
        store = run_jobs.job_store_for_tests()
        store.sessions["run-h"] = {"run_id": "run-h"}
        started = threading.Event()
        release = threading.Event()

        def slow(run_id, force_refresh=False):
            run_jobs.note_run_partial(run_id, {
                "kpis": [{"id": "throughput", "value": 234.67}],
                "zoneStatus": [{"zoneId": "P1"}],
            })
            run_jobs.note_run_partial(run_id, {
                "forecast": {"points": [{"phase": "history_actual", "actual": 1.0}], "futurePoints": 0},
            })
            started.set()
            self.assertTrue(release.wait(2))
            return {"kpis": []}, "ok"

        with patch.object(run_jobs, "_compute_and_persist", slow):
            run_jobs.start_run_compute("run-h", force_refresh=True)
            self.assertTrue(started.wait(2))
            while_scoring = run_jobs.peek_run_compute("run-h")
            release.set()
            for _ in range(50):
                finished = run_jobs.peek_run_compute("run-h")
                if finished and finished["status"] == "completed":
                    break
                time.sleep(0.02)
        partial = while_scoring["partial_payload"]
        self.assertEqual(partial["kpis"][0]["value"], 234.67)
        self.assertEqual(partial["zoneStatus"][0]["zoneId"], "P1")
        self.assertEqual(partial["forecast"]["points"][0]["phase"], "history_actual")
        self.assertEqual(partial["forecast"]["futurePoints"], 0)

    def test_worker_executor_enqueues_without_starting_compute(self):
        """CP03 PR A: RUN_COMPUTE_EXECUTOR=worker only persists queued."""
        store = run_jobs.job_store_for_tests()
        store.sessions["run-w"] = {"run_id": "run-w"}
        calls = {"n": 0}

        def boom(run_id, force_refresh=False):
            calls["n"] += 1
            return {"kpis": []}, "ok"

        with patch.dict("os.environ", {"RUN_COMPUTE_EXECUTOR": "worker"}):
            with patch.object(run_jobs, "_compute_and_persist", boom):
                started = run_jobs.start_run_compute("run-w", force_refresh=True)
                self.assertEqual(started["status"], "queued")
                time.sleep(0.05)
                peek = run_jobs.peek_run_compute("run-w")
        self.assertEqual(peek["status"], "queued")
        self.assertEqual(calls["n"], 0)
        self.assertEqual(store.sessions["run-w"]["run_compute_job"]["status"], "queued")

    def test_worker_executor_keeps_queued_job_after_restart(self):
        store = run_jobs.job_store_for_tests()
        store.sessions["run-w"] = {
            "run_id": "run-w",
            "run_compute_job": {
                "status": "queued",
                "stage": "queued",
                "detail": "",
                "process_token": "previous-process",
                "idempotency_key": "run-w",
            },
        }
        with patch.dict("os.environ", {"RUN_COMPUTE_EXECUTOR": "worker"}):
            peek = run_jobs.peek_run_compute("run-w")
        self.assertEqual(peek["status"], "queued")
        self.assertEqual(store.sessions["run-w"]["run_compute_job"]["status"], "queued")

    def test_worker_execute_runs_after_enqueue(self):
        store = run_jobs.job_store_for_tests()
        store.sessions["run-x"] = {"run_id": "run-x"}

        def done(run_id, force_refresh=False):
            return {"kpis": []}, "ok"

        with patch.dict("os.environ", {"RUN_COMPUTE_EXECUTOR": "worker"}):
            with patch.object(run_jobs, "_compute_and_persist", done):
                started = run_jobs.start_run_compute("run-x", force_refresh=True)
                self.assertEqual(started["status"], "queued")
                run_jobs.execute_run_compute("run-x")
                finished = run_jobs.peek_run_compute("run-x")
        self.assertEqual(finished["status"], "completed")
        self.assertEqual(store.sessions["run-x"]["run_compute_job"]["status"], "completed")

    def test_worker_peek_refreshes_from_durable_not_stale_memory(self):
        """ws-a memory stays queued while worker updates Mongo — UI must see durable."""
        store = run_jobs.job_store_for_tests()
        store.sessions["run-stale"] = {"run_id": "run-stale"}
        with patch.dict("os.environ", {"RUN_COMPUTE_EXECUTOR": "worker"}):
            started = run_jobs.start_run_compute("run-stale", force_refresh=True)
            self.assertEqual(started["status"], "queued")
            store.sessions["run-stale"]["run_compute_job"] = {
                "status": "completed",
                "detail": "ok",
                "stage": "scoring",
                "process_token": "worker-1",
                "idempotency_key": "run-stale",
            }
            peek = run_jobs.peek_run_compute("run-stale")
        self.assertEqual(peek["status"], "completed")
        self.assertEqual(peek["detail"], "ok")


class ModelingContextJobStoreTests(unittest.TestCase):
    def test_patch_and_idempotency_key_round_trip(self):
        import tempfile
        from pathlib import Path

        from backend.app.modeling_context_store import ModelingContextStore

        with tempfile.TemporaryDirectory() as tmp:
            store = ModelingContextStore()
            store._mongo_uri = None
            store._mongo_collection = None
            store._file_path = Path(tmp) / "sessions.json"
            record = {
                "run_id": "run-1",
                "tenant": "tenant-a",
                "vcpps": "plant-a",
                "idempotency_key": "submit-1",
                "created_at": "2026-10-14T00:00:00+00:00",
            }
            store.create_session(record)
            self.assertTrue(store.patch_session("run-1", {"run_compute_job": {"status": "failed", "detail": "stopped"}}))
            found, _backend, status, _warnings = store.find_session_by_idempotency_key("submit-1")
            self.assertEqual(found["run_compute_job"]["detail"], "stopped")
            self.assertEqual(found["tenant"], "tenant-a")

    def test_delete_removes_only_the_matching_session(self):
        import tempfile
        from pathlib import Path

        from backend.app.modeling_context_store import ModelingContextStore

        with tempfile.TemporaryDirectory() as tmp:
            store = ModelingContextStore()
            store._mongo_uri = None
            store._mongo_collection = None
            store._file_path = Path(tmp) / "sessions.json"
            store.create_session({"run_id": "run-1", "tenant": "tenant-a", "vcpps": "plant-a", "created_at": "1"})
            store.create_session({"run_id": "run-2", "tenant": "tenant-a", "vcpps": "plant-a", "created_at": "2"})
            deleted, status, _warnings = store.delete_session("run-1", "tenant-a", "plant-b")
            self.assertFalse(deleted)
            self.assertEqual(status, "missing")
            deleted, status, _warnings = store.delete_session("run-1", "tenant-a", "plant-a")
            self.assertTrue(deleted)
            self.assertEqual(status, "deleted")
            remaining, _backend, _status, _warnings = store.list_sessions("tenant-a", "plant-a")
            self.assertEqual([item["run_id"] for item in remaining], ["run-2"])

    def test_claim_queued_run_compute_job_takes_oldest_queued(self):
        import tempfile
        from pathlib import Path

        from backend.app.modeling_context_store import ModelingContextStore

        with tempfile.TemporaryDirectory() as tmp:
            store = ModelingContextStore()
            store._mongo_uri = None
            store._mongo_collection = None
            store._file_path = Path(tmp) / "sessions.json"
            store.create_session({
                "run_id": "run-old",
                "tenant": "tenant-a",
                "vcpps": "plant-a",
                "created_at": "1",
                "run_compute_job": {
                    "status": "queued",
                    "stage": "queued",
                    "force_refresh": True,
                    "updated_at": "2026-10-19T10:00:00+00:00",
                },
            })
            store.create_session({
                "run_id": "run-new",
                "tenant": "tenant-a",
                "vcpps": "plant-a",
                "created_at": "2",
                "run_compute_job": {
                    "status": "queued",
                    "stage": "queued",
                    "force_refresh": False,
                    "updated_at": "2026-10-19T11:00:00+00:00",
                },
            })
            claimed = store.claim_queued_run_compute_job(worker_id="worker-1")
            self.assertIsNotNone(claimed)
            self.assertEqual(claimed["run_id"], "run-old")
            self.assertEqual(claimed["run_compute_job"]["status"], "running")
            self.assertEqual(claimed["run_compute_job"]["claimed_by"], "worker-1")
            self.assertTrue(claimed["run_compute_job"]["force_refresh"])
            again = store.claim_queued_run_compute_job(worker_id="worker-1")
            self.assertEqual(again["run_id"], "run-new")
            empty = store.claim_queued_run_compute_job(worker_id="worker-1")
            self.assertIsNone(empty)


if __name__ == "__main__":
    unittest.main()
