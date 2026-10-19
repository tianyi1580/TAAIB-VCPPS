"""Durable Timescale read checkpoints for mid-job resume (CP03).

After each finished time partition, a slice parquet and checkpoint.json are
written. Retry continues from next_slice_index when the fingerprint still
matches the same window and machine scope. A process restart can resume
because state is on disk, not only in the worker thread.
"""

from __future__ import annotations

import hashlib
import json
import logging
import os
import shutil
from pathlib import Path
from typing import Any, Dict, List, Optional, Sequence

import pandas as pd

logger = logging.getLogger(__name__)


def checkpoint_root() -> Path:
    raw = (
        os.getenv("RUN_COMPUTE_CHECKPOINT_ROOT")
        or os.getenv("SPARK_LAKEHOUSE_OUTPUT_ROOT")
        or ""
    ).strip()
    if raw:
        return Path(raw) / "run_compute_checkpoints"
    return Path(os.getenv("TMPDIR") or os.getenv("TEMP") or "/tmp") / "taaib_run_compute_checkpoints"


def checkpoint_dir_for_run(run_id: str) -> Path:
    safe = "".join(ch if ch.isalnum() or ch in "-_" else "_" for ch in str(run_id or "").strip())[:120]
    return checkpoint_root() / (safe or "unknown_run")


def read_fingerprint(
    *,
    window_start: str,
    window_end: str,
    machine_ids: Sequence[str] | None = None,
    signal_ids: Sequence[str] | None = None,
    partition_hours: float = 1.0,
) -> str:
    machines = ",".join(sorted(str(item).strip() for item in (machine_ids or []) if str(item).strip()))
    signals = ",".join(sorted(str(item).strip() for item in (signal_ids or []) if str(item).strip()))
    raw = "|".join(
        [
            str(window_start or "").strip(),
            str(window_end or "").strip(),
            machines,
            signals,
            str(float(partition_hours)),
        ]
    )
    return hashlib.sha256(raw.encode("utf-8")).hexdigest()[:32]


def _meta_path(directory: Path) -> Path:
    return directory / "checkpoint.json"


def _slice_stem(directory: Path, slice_index: int) -> Path:
    return directory / f"slice_{int(slice_index):04d}"


def _parquet_available() -> bool:
    try:
        import pyarrow  # noqa: F401

        return True
    except Exception:
        try:
            import fastparquet  # noqa: F401

            return True
        except Exception:
            return False


def _write_slice_frame(path_stem: Path, frame: pd.DataFrame) -> str:
    """Prefer parquet; fall back to pickle when no parquet engine is installed."""
    if _parquet_available():
        path = path_stem.with_suffix(".parquet")
        frame.to_parquet(path, index=False)
        return "parquet"
    path = path_stem.with_suffix(".pkl")
    frame.to_pickle(path)
    return "pickle"


def _read_slice_frame(path_stem: Path) -> pd.DataFrame:
    parquet_path = path_stem.with_suffix(".parquet")
    pickle_path = path_stem.with_suffix(".pkl")
    if parquet_path.is_file():
        return pd.read_parquet(parquet_path)
    if pickle_path.is_file():
        return pd.read_pickle(pickle_path)
    raise FileNotFoundError(f"missing checkpoint slice: {parquet_path} or {pickle_path}")


def load_meta(run_id: str) -> Optional[Dict[str, Any]]:
    path = _meta_path(checkpoint_dir_for_run(run_id))
    if not path.is_file():
        return None
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
        return data if isinstance(data, dict) else None
    except Exception:
        logger.exception("Could not read compute read checkpoint: run_id=%s", run_id)
        return None


def clear_checkpoint(run_id: str) -> None:
    directory = checkpoint_dir_for_run(run_id)
    if directory.exists():
        shutil.rmtree(directory, ignore_errors=True)


def matching_resume_index(run_id: str, fingerprint: str) -> int:
    meta = load_meta(run_id)
    if not meta:
        return 0
    if str(meta.get("fingerprint") or "") != str(fingerprint):
        clear_checkpoint(run_id)
        return 0
    try:
        return max(0, int(meta.get("next_slice_index") or 0))
    except Exception:
        return 0


def load_completed_frames(run_id: str, *, up_to_slice_index: int) -> List[pd.DataFrame]:
    directory = checkpoint_dir_for_run(run_id)
    frames: List[pd.DataFrame] = []
    for index in range(max(0, int(up_to_slice_index))):
        frames.append(_read_slice_frame(_slice_stem(directory, index)))
    return frames


def save_completed_slice(
    run_id: str,
    *,
    fingerprint: str,
    slice_index: int,
    slice_start: str,
    slice_end: str,
    frame: pd.DataFrame,
    slice_count: int,
) -> Dict[str, Any]:
    directory = checkpoint_dir_for_run(run_id)
    directory.mkdir(parents=True, exist_ok=True)
    fmt = _write_slice_frame(_slice_stem(directory, slice_index), frame)
    meta = {
        "run_id": run_id,
        "fingerprint": fingerprint,
        "next_slice_index": int(slice_index) + 1,
        "last_slice_start": slice_start,
        "last_slice_end": slice_end,
        "slice_count": int(slice_count),
        "slice_format": fmt,
    }
    _meta_path(directory).write_text(json.dumps(meta, indent=2), encoding="utf-8")
    return meta
