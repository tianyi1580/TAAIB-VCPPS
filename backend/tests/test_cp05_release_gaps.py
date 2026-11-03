"""CP05 release gaps: OBS-01 run_id chain, NEG-02 mapping miss, NEG-03 tenant, NEG-06 durable after leave."""

from __future__ import annotations

import logging
import unittest
from unittest import mock

from backend.app import run_compute_worker
from backend.app import run_jobs
from backend.app.services import _humanize_unavailable_reason
from backend.app.telemetry_batches import authorized_cache_key
from backend.app.vcpps_sku import document_signal_ids, signals_with_zero_rows


class Cp05Obs01RunIdChainTests(unittest.TestCase):
    """OBS-01: durable run_id is the correlation key across enqueue → claim → execute."""

    def setUp(self):
        run_jobs.reset_run_jobs_for_tests()

    def tearDown(self):
        run_jobs.reset_run_jobs_for_tests()

    def test_claimed_log_carries_same_run_id_as_enqueue(self):
        store = run_jobs.job_store_for_tests()
        store.sessions["run-obs01"] = {"run_id": "run-obs01", "tenant": "tenant-a", "vcpps": "plant-a"}

        def done(run_id, force_refresh=False):
            return {"kpis": []}, "ok"

        with mock.patch.dict("os.environ", {"RUN_COMPUTE_EXECUTOR": "worker"}, clear=False):
            with mock.patch.object(run_jobs, "_compute_and_persist", done):
                started = run_jobs.start_run_compute("run-obs01", force_refresh=True)
                self.assertEqual(started["status"], "queued")

                def claim(_worker_id):
                    job = store.sessions["run-obs01"]["run_compute_job"]
                    if job.get("status") != "queued":
                        return None
                    job["status"] = "running"
                    job["claimed_by"] = "worker-obs"
                    job["process_token"] = "worker-obs"
                    return {"run_id": "run-obs01", "run_compute_job": dict(job)}

                with self.assertLogs("backend.app.run_compute_worker", level=logging.INFO) as captured:
                    self.assertTrue(
                        run_compute_worker.run_once(
                            worker_id="worker-obs",
                            claim_fn=claim,
                            execute_fn=run_jobs.execute_run_compute,
                        )
                    )

        claim_lines = [line for line in captured.output if "Claimed run compute job" in line]
        self.assertEqual(len(claim_lines), 1)
        self.assertIn("run_id=run-obs01", claim_lines[0])
        self.assertIn("worker_id=worker-obs", claim_lines[0])
        finished = run_jobs.peek_run_compute("run-obs01")
        self.assertEqual(finished["status"], "completed")


class Cp05Neg02MappingMissTests(unittest.TestCase):
    """NEG-02: missing document signals are reported; statuses are not fabricated success."""

    def test_zero_row_document_signals_list_missing_ids(self):
        payload = {
            "data": {
                "processAreas": {
                    "SKU1": [
                        {
                            "id": "P1",
                            "machineries": [
                                {
                                    "id": "P1M1",
                                    "sensors": [{"id": "P1M1S1"}, {"id": "P1M1S2"}],
                                    "actuators": [{"id": "P1M1A1"}],
                                }
                            ],
                        }
                    ]
                }
            }
        }
        signals = document_signal_ids(payload)
        gap = signals_with_zero_rows(signals, ["P1M1S1"])
        self.assertEqual(gap["documentSignalCount"], 3)
        self.assertEqual(gap["signalsWithZeroRows"], 2)
        self.assertEqual(sorted(gap["missingSignalIds"]), ["P1M1A1", "P1M1S2"])

    def test_no_rows_reason_is_explicit_not_success(self):
        text = _humanize_unavailable_reason("no_telemetry_rows_in_window")
        self.assertIn("No live telemetry rows", text)
        self.assertNotIn("score", text.lower())

    def test_model_unavailable_token_stays_unavailable_copy(self):
        text = _humanize_unavailable_reason("model unavailable")
        self.assertTrue(text)
        # Must not pretend a numeric score succeeded.
        self.assertNotRegex(text.lower(), r"\b\d+(\.\d+)?\s*%")


class Cp05Neg03TenantIsolationTests(unittest.TestCase):
    """NEG-03: cache keys and session deletes stay tenant-scoped."""

    def test_cache_key_differs_across_tenants(self):
        left = authorized_cache_key(
            tenant_schema="taaib_tenant_aaaa",
            vcpps_id="plant-1",
            purpose="window_count",
            start_utc="2026-10-31T08:00:00Z",
            end_utc="2026-10-31T12:00:00Z",
        )
        right = authorized_cache_key(
            tenant_schema="taaib_tenant_bbbb",
            vcpps_id="plant-1",
            purpose="window_count",
            start_utc="2026-10-31T08:00:00Z",
            end_utc="2026-10-31T12:00:00Z",
        )
        self.assertNotEqual(left, right)

    def test_session_delete_requires_matching_tenant_and_plant(self):
        import tempfile
        from pathlib import Path

        from backend.app.modeling_context_store import ModelingContextStore

        with tempfile.TemporaryDirectory() as tmp:
            store = ModelingContextStore()
            store._mongo_uri = None
            store._mongo_collection = None
            store._file_path = Path(tmp) / "sessions.json"
            store.create_session(
                {
                    "run_id": "run-t",
                    "tenant": "tenant-a",
                    "vcpps": "plant-a",
                    "created_at": "1",
                }
            )
            deleted, status, _warnings = store.delete_session("run-t", "tenant-a", "plant-b")
            self.assertFalse(deleted)
            self.assertEqual(status, "missing")
            deleted, status, _warnings = store.delete_session("run-t", "tenant-a", "plant-a")
            self.assertTrue(deleted)


class Cp05Neg06DurableAfterLeaveTests(unittest.TestCase):
    """NEG-06: leaving the browser does not lose durable job state (in-memory wipe)."""

    def setUp(self):
        run_jobs.reset_run_jobs_for_tests()

    def tearDown(self):
        run_jobs.reset_run_jobs_for_tests()

    def test_peek_survives_cleared_in_memory_after_enqueue(self):
        store = run_jobs.job_store_for_tests()
        store.sessions["run-leave"] = {"run_id": "run-leave", "tenant": "tenant-a", "vcpps": "plant-a"}

        with mock.patch.dict("os.environ", {"RUN_COMPUTE_EXECUTOR": "worker"}, clear=False):
            started = run_jobs.start_run_compute("run-leave", force_refresh=True)
            self.assertEqual(started["status"], "queued")
            # Simulate UI process memory gone (new tab / closed browser hitting another worker).
            with run_jobs._lock:
                run_jobs._jobs.clear()
            peek = run_jobs.peek_run_compute("run-leave")

        self.assertIsNotNone(peek)
        self.assertEqual(peek["status"], "queued")
        self.assertEqual(store.sessions["run-leave"]["run_compute_job"]["status"], "queued")

    def test_thread_restart_marks_interrupted_but_keeps_session(self):
        with mock.patch.dict("os.environ", {"RUN_COMPUTE_EXECUTOR": "thread"}, clear=False):
            run_jobs.reset_run_jobs_for_tests()
            store = run_jobs.job_store_for_tests()
            store.sessions["run-restart"] = {
                "run_id": "run-restart",
                "tenant": "tenant-a",
                "vcpps": "plant-a",
                "stream": "live",
                "run_compute_job": {
                    "status": "running",
                    "stage": "reading",
                    "detail": "",
                    "process_token": "other-process",
                    "idempotency_key": "run-restart",
                },
            }
            peek = run_jobs.peek_run_compute("run-restart")
        self.assertEqual(peek["status"], "failed")
        self.assertEqual(peek["detail"], run_jobs.PROCESS_RESTART_DETAIL)
        self.assertEqual(store.sessions["run-restart"]["vcpps"], "plant-a")
        self.assertEqual(store.sessions["run-restart"]["stream"], "live")


if __name__ == "__main__":
    unittest.main()
