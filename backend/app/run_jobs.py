"""In-process run-compute jobs.

The public Intelligence nginx closes a request after 60 seconds. Saving a
modeling context must return before that, so the heavy compute runs on a
background thread in this single uvicorn worker. A later GET reads the status
or the cached result. This is not a durable queue: a process restart drops a
job that has not finished writing its result.
"""

from __future__ import annotations

import logging
import threading
from typing import Any, Dict, Optional

logger = logging.getLogger(__name__)

_lock = threading.Lock()
_jobs: Dict[str, Dict[str, Any]] = {}
_ACTIVE = {"queued", "running"}


def reset_run_jobs_for_tests() -> None:
    with _lock:
        _jobs.clear()


def peek_run_compute(run_id: str) -> Optional[Dict[str, Any]]:
    key = str(run_id or "").strip()
    if not key:
        return None
    with _lock:
        current = _jobs.get(key)
        return dict(current) if current else None


def start_run_compute(run_id: str, *, force_refresh: bool = False) -> Dict[str, Any]:
    """Start compute unless this run already has a queued or running job."""
    key = str(run_id or "").strip()
    if not key:
        return {"status": "failed", "detail": "missing_run_id", "force_refresh": force_refresh}

    with _lock:
        current = _jobs.get(key)
        if current and current.get("status") in _ACTIVE:
            return dict(current)
        state = {
            "status": "queued",
            "detail": "",
            "force_refresh": bool(force_refresh),
        }
        _jobs[key] = state
        threading.Thread(
            target=_execute,
            args=(key,),
            name=f"run-compute-{key[:24]}",
            daemon=True,
        ).start()
        return dict(state)


def _compute_and_persist(run_id: str, *, force_refresh: bool) -> tuple[Any, str]:
    from .run_compute import compute_and_persist_run_dashboard

    return compute_and_persist_run_dashboard(
        run_id,
        force_refresh=force_refresh,
        blocking=True,
    )


def _execute(run_id: str) -> None:
    with _lock:
        job = _jobs.get(run_id)
        if not job:
            return
        job["status"] = "running"
        force_refresh = bool(job.get("force_refresh"))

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
        logger.info(
            "Background run compute finished: run_id=%s status=%s detail=%s",
            run_id,
            job["status"],
            job["detail"],
        )
