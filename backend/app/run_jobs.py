"""Background run-compute jobs with a durable status record.

The public Intelligence nginx closes a request after 60 seconds. Saving a
modeling context must return before that, so the heavy compute runs on a
background thread in this single uvicorn worker. The saved setup stays in the
modeling-context session. Job status is written onto that same session, so a
process restart does not forget a run that had not finished: the run is marked
failed, the reason is kept, and a later retry uses the same setup.

Only one heavy compute runs at a time in this process by default
(RUN_COMPUTE_MAX_CONCURRENT=1). Extra runs stay queued until a slot opens.
This does not change which Timescale rows the compute reads.

Executor mode (RUN_COMPUTE_EXECUTOR):
- Compose / live default after PR C: worker (ws-a enqueues; companion
  `ws-a-run-compute-worker` claims and executes outside uvicorn).
- Python fallback when unset: thread (keeps unit tests and bare uvicorn safe).
- thread: emergency rollback — daemon inside ws-a again.
"""

from __future__ import annotations

import logging
import os
import threading
import uuid
from datetime import datetime, timezone
from typing import Any, Dict, Optional, Protocol

logger = logging.getLogger(__name__)

_lock = threading.Lock()
_jobs: Dict[str, Dict[str, Any]] = {}
_ACTIVE = {"queued", "running"}
_PROCESS_TOKEN = uuid.uuid4().hex
_recovered = False
_job_store: Optional["_JobStore"] = None


def _max_concurrent_computes() -> int:
    raw = (os.getenv("RUN_COMPUTE_MAX_CONCURRENT") or "1").strip()
    try:
        return max(1, min(8, int(raw)))
    except Exception:
        return 1


def _executor_mode() -> str:
    """thread = in-process daemon; worker = enqueue only for external claim."""
    raw = (os.getenv("RUN_COMPUTE_EXECUTOR") or "thread").strip().lower()
    if raw in {"worker", "external"}:
        return "worker"
    return "thread"


_compute_slots = threading.BoundedSemaphore(_max_concurrent_computes())

PROCESS_RESTART_DETAIL = (
    "The server restarted before this run finished. The saved setup is still here."
)


class _JobStore(Protocol):
    def read_job(self, run_id: str) -> Optional[Dict[str, Any]]:
        ...

    def write_job(self, run_id: str, job: Dict[str, Any]) -> None:
        ...

    def interrupted(self) -> list[tuple[str, Dict[str, Any]]]:
        ...


class _MemoryJobStore:
    """Test stand-in. Production uses the modeling-context session store."""

    def __init__(self) -> None:
        self.sessions: Dict[str, Dict[str, Any]] = {}

    def read_job(self, run_id: str) -> Optional[Dict[str, Any]]:
        doc = self.sessions.get(run_id)
        job = doc.get("run_compute_job") if isinstance(doc, dict) else None
        return dict(job) if isinstance(job, dict) else None

    def write_job(self, run_id: str, job: Dict[str, Any]) -> None:
        doc = self.sessions.get(run_id)
        if not isinstance(doc, dict):
            return
        doc["run_compute_job"] = dict(job)

    def interrupted(self) -> list[tuple[str, Dict[str, Any]]]:
        rows: list[tuple[str, Dict[str, Any]]] = []
        for run_id, doc in self.sessions.items():
            job = doc.get("run_compute_job") if isinstance(doc, dict) else None
            if isinstance(job, dict) and job.get("status") in _ACTIVE:
                rows.append((run_id, dict(job)))
        return rows


class _SessionJobStore:
    def __init__(self) -> None:
        from .modeling_context_store import ModelingContextStore

        self._sessions = ModelingContextStore()

    def read_job(self, run_id: str) -> Optional[Dict[str, Any]]:
        doc, _backend, _status, _warnings = self._sessions.get_session(run_id)
        job = doc.get("run_compute_job") if isinstance(doc, dict) else None
        return dict(job) if isinstance(job, dict) else None

    def write_job(self, run_id: str, job: Dict[str, Any]) -> None:
        self._sessions.patch_session(run_id, {"run_compute_job": dict(job)})

    def interrupted(self) -> list[tuple[str, Dict[str, Any]]]:
        rows: list[tuple[str, Dict[str, Any]]] = []
        for doc in self._sessions.list_sessions_with_job_status(set(_ACTIVE)):
            run_id = str(doc.get("run_id") or "").strip()
            job = doc.get("run_compute_job")
            if run_id and isinstance(job, dict):
                rows.append((run_id, dict(job)))
        return rows


def _store() -> _JobStore:
    global _job_store
    if _job_store is None:
        _job_store = _SessionJobStore()
    return _job_store


def reset_run_jobs_for_tests() -> None:
    global _job_store, _recovered, _PROCESS_TOKEN, _compute_slots
    with _lock:
        _jobs.clear()
    _job_store = _MemoryJobStore()
    _recovered = False
    _PROCESS_TOKEN = uuid.uuid4().hex
    _compute_slots = threading.BoundedSemaphore(_max_concurrent_computes())


def job_store_for_tests() -> _MemoryJobStore:
    store = _store()
    if not isinstance(store, _MemoryJobStore):
        raise RuntimeError("Test job store is not installed. Call reset_run_jobs_for_tests() first.")
    return store


_STAGES = {"queued", "reading", "scoring"}


def _stamp(status: str, *, detail: str = "", force_refresh: bool = False, idempotency_key: str = "") -> Dict[str, Any]:
    return {
        "status": status,
        "stage": "queued",
        "detail": detail,
        "force_refresh": bool(force_refresh),
        "idempotency_key": idempotency_key,
        "process_token": _PROCESS_TOKEN,
        "updated_at": datetime.now(timezone.utc).isoformat(),
    }


def _persist(run_id: str, job: Dict[str, Any]) -> None:
    try:
        _store().write_job(run_id, job)
    except Exception:
        logger.exception("Could not store run compute status: run_id=%s", run_id)


def _remember(run_id: str, job: Dict[str, Any]) -> Dict[str, Any]:
    stored = dict(job)
    with _lock:
        _jobs[run_id] = stored
    _persist(run_id, stored)
    return dict(stored)


def _ensure_recovered() -> None:
    """A restarted process has no thread for jobs this process did not start."""
    global _recovered
    with _lock:
        if _recovered:
            return
        _recovered = True
    # External worker owns queued/running jobs; ws-a must not fail them on restart.
    if _executor_mode() == "worker":
        return
    try:
        interrupted = _store().interrupted()
    except Exception:
        logger.exception("Could not scan unfinished run compute jobs")
        return
    for run_id, job in interrupted:
        if str(job.get("process_token") or "") == _PROCESS_TOKEN:
            continue
        if job.get("status") not in _ACTIVE:
            continue
        failed = dict(job)
        failed["status"] = "failed"
        failed["detail"] = PROCESS_RESTART_DETAIL
        failed["updated_at"] = datetime.now(timezone.utc).isoformat()
        _remember(run_id, failed)
        logger.info("Marked interrupted run compute failed after restart: run_id=%s", run_id)


def note_run_partial(run_id: str, payload: Dict[str, Any]) -> None:
    """Keep cards that are already ready while scoring is still going.

    The finished dashboard is still written by the compute itself. This copy
    is dropped when the job ends, so a restart cannot show it as the result.
    """
    key = str(run_id or "").strip()
    if not key or not isinstance(payload, dict):
        return
    forecast = payload.get("forecast") if isinstance(payload.get("forecast"), dict) else None
    has_history = bool(forecast and forecast.get("points"))
    if not payload.get("kpis") and not payload.get("zoneStatus") and not has_history:
        return
    _ensure_recovered()
    with _lock:
        job = _jobs.get(key)
        if not job or job.get("status") not in _ACTIVE:
            return
        current = job.get("partial_payload") if isinstance(job.get("partial_payload"), dict) else {}
        kpis = list(payload["kpis"]) if "kpis" in payload else list(current.get("kpis") or [])
        zones = list(payload["zoneStatus"]) if "zoneStatus" in payload else list(current.get("zoneStatus") or [])
        stored_forecast = forecast if has_history else current.get("forecast")
        partial_payload: Dict[str, Any] = {"kpis": kpis, "zoneStatus": zones}
        if isinstance(stored_forecast, dict) and stored_forecast.get("points"):
            partial_payload["forecast"] = stored_forecast
        job["partial_payload"] = partial_payload
        job["updated_at"] = datetime.now(timezone.utc).isoformat()
        stored = dict(job)
    _persist(key, stored)


def note_run_stage(run_id: str, stage: str) -> None:
    """Record queued, reading, or scoring. This does not change the Timescale read."""
    key = str(run_id or "").strip()
    normalized = str(stage or "").strip().lower()
    if not key or normalized not in _STAGES:
        return
    _ensure_recovered()
    with _lock:
        job = _jobs.get(key)
        if not job or job.get("status") not in _ACTIVE:
            return
        if str(job.get("stage") or "") == normalized:
            return
        job["stage"] = normalized
        job["updated_at"] = datetime.now(timezone.utc).isoformat()
        stored = dict(job)
    _persist(key, stored)


def peek_run_compute(run_id: str) -> Optional[Dict[str, Any]]:
    _ensure_recovered()
    key = str(run_id or "").strip()
    if not key:
        return None
    # thread mode: same process owns the job, memory is fine.
    # worker mode: companion process updates Mongo — never trust stale ACTIVE memory.
    if _executor_mode() != "worker":
        with _lock:
            current = _jobs.get(key)
            if current:
                return dict(current)
    try:
        durable = _store().read_job(key)
    except Exception:
        logger.exception("Could not read stored run compute status: run_id=%s", key)
        return None
    if not durable:
        return None
    if durable.get("status") in _ACTIVE and str(durable.get("process_token") or "") != _PROCESS_TOKEN:
        if _executor_mode() == "worker":
            with _lock:
                _jobs[key] = dict(durable)
            return dict(durable)
        failed = dict(durable)
        failed["status"] = "failed"
        failed["detail"] = PROCESS_RESTART_DETAIL
        failed["updated_at"] = datetime.now(timezone.utc).isoformat()
        return _remember(key, failed)
    with _lock:
        _jobs[key] = dict(durable)
    return dict(durable)


def start_run_compute(run_id: str, *, force_refresh: bool = False) -> Dict[str, Any]:
    """Enqueue compute. Thread mode also starts a daemon; worker mode only persists queued."""
    _ensure_recovered()
    key = str(run_id or "").strip()
    if not key:
        return {"status": "failed", "detail": "missing_run_id", "force_refresh": force_refresh}

    try:
        durable = _store().read_job(key)
    except Exception:
        logger.exception("Could not read stored run compute status: run_id=%s", key)
        durable = None

    # Prefer durable ACTIVE in worker mode so a finished/claimed job is not re-enqueued
    # from stale ws-a memory.
    if (
        _executor_mode() == "worker"
        and durable
        and durable.get("status") in _ACTIVE
    ):
        with _lock:
            _jobs[key] = dict(durable)
        return dict(durable)

    with _lock:
        current = _jobs.get(key)
        if current and current.get("status") in _ACTIVE:
            return dict(current)
        if (
            not current
            and durable
            and durable.get("status") in _ACTIVE
            and str(durable.get("process_token") or "") == _PROCESS_TOKEN
        ):
            _jobs[key] = dict(durable)
            return dict(durable)
        state = _stamp("queued", force_refresh=force_refresh, idempotency_key=key)
        _jobs[key] = state
        persisted = dict(state)
    _persist(key, persisted)
    if _executor_mode() == "thread":
        threading.Thread(
            target=_execute,
            args=(key,),
            name=f"run-compute-{key[:24]}",
            daemon=True,
        ).start()
    else:
        logger.info("Run compute enqueued for external worker: run_id=%s", key)
    return dict(persisted)


def execute_run_compute(run_id: str) -> None:
    """Run a job that is already queued or claimed. Used by the external worker (PR B)."""
    key = str(run_id or "").strip()
    if not key:
        return
    try:
        durable = _store().read_job(key)
    except Exception:
        logger.exception("Could not load run compute for execute: run_id=%s", key)
        durable = None
    with _lock:
        if key not in _jobs and isinstance(durable, dict):
            _jobs[key] = dict(durable)
        elif key not in _jobs:
            return
    _execute(key)


def _start_scope_recompute_if_pending(run_id: str) -> None:
    """A selection saved while a read is already running starts after that read finishes."""
    try:
        from .modeling_context_store import ModelingContextStore

        store = ModelingContextStore()
        doc, _backend, _status, _warnings = store.get_session(run_id)
        if not isinstance(doc, dict) or not doc.get("pending_scope_recompute"):
            return
        store.patch_session(run_id, {"pending_scope_recompute": False})
    except Exception:
        logger.exception("Could not read a pending machine-scope recompute: run_id=%s", run_id)
        return
    logger.info("Starting machine-scope recompute: run_id=%s", run_id)
    start_run_compute(run_id, force_refresh=True)


def _compute_and_persist(run_id: str, *, force_refresh: bool) -> tuple[Any, str]:
    from .run_compute import compute_and_persist_run_dashboard

    return compute_and_persist_run_dashboard(
        run_id,
        force_refresh=force_refresh,
        blocking=True,
    )


def _execute(run_id: str) -> None:
    # Stay queued until a compute slot is free (default: one heavy job per process).
    _compute_slots.acquire()
    try:
        with _lock:
            job = _jobs.get(run_id)
            if not job:
                return
            job["status"] = "running"
            job["updated_at"] = datetime.now(timezone.utc).isoformat()
            running = dict(job)
            force_refresh = bool(job.get("force_refresh"))
        _persist(run_id, running)

        try:
            payload, status = _compute_and_persist(run_id, force_refresh=force_refresh)
        except Exception as exc:
            logger.exception("Background run compute failed: run_id=%s", run_id)
            payload, status = None, f"run_compute_exception:{exc}"

        with _lock:
            job = _jobs.get(run_id)
            if not job:
                return
            if payload:
                job["status"] = "completed"
                job["detail"] = str(status or "ok")
            else:
                job["status"] = "failed"
                job["detail"] = str(status or "run_compute_failed")
            job.pop("partial_payload", None)
            job["updated_at"] = datetime.now(timezone.utc).isoformat()
            finished = dict(job)
            logger.info(
                "Background run compute finished: run_id=%s status=%s detail=%s",
                run_id,
                job["status"],
                job["detail"],
            )
        _persist(run_id, finished)
    finally:
        _compute_slots.release()
    _start_scope_recompute_if_pending(run_id)
