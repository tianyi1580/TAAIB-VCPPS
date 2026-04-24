from __future__ import annotations

import logging
import os
from pathlib import Path
from typing import Union

import pandas as pd

logger = logging.getLogger(__name__)

PathLike = Union[str, Path]

_PRIMARY_ENGINE = "pyarrow"
_LEGACY_ENGINES = ("fastparquet",)


def _engine_path(path: Path) -> Union[str, Path]:
    raw = str(path.resolve())
    if os.name == "nt" and not raw.startswith("\\\\?\\"):
        return f"\\\\?\\{raw}"
    return path


def write_parquet(df: pd.DataFrame, path: PathLike, *, index: bool = False) -> None:
    """Write parquet using a single explicit engine to keep artifacts portable."""
    target = Path(path)
    target.parent.mkdir(parents=True, exist_ok=True)
    df.to_parquet(_engine_path(target), index=index, engine=_PRIMARY_ENGINE)


def read_parquet(path: PathLike, *, allow_legacy_fallback: bool = True) -> pd.DataFrame:
    """Read parquet via pyarrow first, with optional legacy-engine fallback."""
    target = Path(path)
    try:
        return pd.read_parquet(_engine_path(target), engine=_PRIMARY_ENGINE)
    except Exception as exc:
        if not allow_legacy_fallback:
            raise
        for engine in _LEGACY_ENGINES:
            try:
                logger.warning(
                    "Primary parquet engine read failed for %s (%s); retrying with %s.",
                    target,
                    exc,
                    engine,
                )
                return pd.read_parquet(_engine_path(target), engine=engine)
            except Exception:
                continue
        raise
