from __future__ import annotations

import json
from pathlib import Path
from typing import Dict

from .models import SelectionWaiver


def load_waivers(path: str | Path | None) -> Dict[str, SelectionWaiver]:
    if path is None:
        return {}
    payload = json.loads(Path(path).read_text(encoding="utf-8"))
    rows = payload.get("waivers", payload if isinstance(payload, list) else [])
    waivers = [SelectionWaiver.model_validate(row) for row in rows]
    if len({w.case_id for w in waivers}) != len(waivers):
        raise ValueError("Duplicate waiver case_id")
    return {w.case_id: w for w in waivers}
