"""External run-compute worker (CP03 PR C).

Polls Mongo modeling-context sessions for queued jobs, claims one, and runs
compute outside the ws-a uvicorn process. Compose runs this next to ws-a with
RUN_COMPUTE_EXECUTOR=worker so API requests only enqueue.
"""

from __future__ import annotations

import logging
import os
import socket
import time
import uuid
from typing import Any, Callable, Dict, Optional

logger = logging.getLogger(__name__)


def _worker_id() -> str:
    raw = (os.getenv("RUN_COMPUTE_WORKER_ID") or "").strip()
    if raw:
        return raw
    host = socket.gethostname() or "host"
    return f"run-compute-worker:{host}:{uuid.uuid4().hex[:8]}"


def _poll_seconds() -> float:
    raw = (os.getenv("RUN_COMPUTE_WORKER_POLL_SECONDS") or "2").strip()
    try:
        return max(0.2, min(60.0, float(raw)))
    except Exception:
        return 2.0


def _claim_next(worker_id: str) -> Optional[Dict[str, Any]]:
    from .modeling_context_store import ModelingContextStore

    return ModelingContextStore().claim_queued_run_compute_job(worker_id=worker_id)


def _execute(run_id: str) -> None:
    from .run_jobs import execute_run_compute

    execute_run_compute(run_id)


def _bind_worker_process_token(worker_id: str) -> None:
    """Claim writes process_token=worker_id; recovery must treat that as this process."""
    from . import run_jobs

    run_jobs._PROCESS_TOKEN = str(worker_id)
    # Same as ws-a compose: do not fail ACTIVE jobs owned by this worker.
    os.environ.setdefault("RUN_COMPUTE_EXECUTOR", "worker")


def run_once(
    *,
    worker_id: str,
    claim_fn: Optional[Callable[[str], Optional[Dict[str, Any]]]] = None,
    execute_fn: Optional[Callable[[str], None]] = None,
) -> bool:
    """Claim and execute one job. Returns True when work ran."""
    claim = claim_fn or _claim_next
    execute = execute_fn or _execute
    claimed = claim(worker_id)
    if not claimed or not claimed.get("run_id"):
        return False
    run_id = str(claimed["run_id"])
    logger.info("Claimed run compute job: run_id=%s worker_id=%s", run_id, worker_id)
    execute(run_id)
    return True


def run_loop(
    *,
    worker_id: Optional[str] = None,
    poll_seconds: Optional[float] = None,
    max_iterations: Optional[int] = None,
    claim_fn: Optional[Callable[[str], Optional[Dict[str, Any]]]] = None,
    execute_fn: Optional[Callable[[str], None]] = None,
    sleep_fn: Callable[[float], None] = time.sleep,
) -> None:
    """Poll forever (or until max_iterations) for queued run_compute jobs."""
    wid = str(worker_id or _worker_id())
    _bind_worker_process_token(wid)
    delay = float(poll_seconds if poll_seconds is not None else _poll_seconds())
    logger.info("Run compute worker started: worker_id=%s poll_seconds=%s", wid, delay)
    iterations = 0
    while True:
        if max_iterations is not None and iterations >= max_iterations:
            return
        iterations += 1
        try:
            worked = run_once(worker_id=wid, claim_fn=claim_fn, execute_fn=execute_fn)
        except Exception:
            logger.exception("Run compute worker iteration failed: worker_id=%s", wid)
            worked = False
        if not worked:
            sleep_fn(delay)


def main() -> None:
    logging.basicConfig(
        level=(os.getenv("LOG_LEVEL") or "INFO").upper(),
        format="%(asctime)s %(levelname)s %(name)s %(message)s",
    )
    run_loop()


if __name__ == "__main__":
    main()
