from __future__ import annotations

import hashlib
import json
from typing import Any, Mapping


def stable_parameters_hash(value: Mapping[str, Any]) -> str:
    """Hash invocation parameters without persisting raw protected payloads in traces."""
    payload = json.dumps(value, sort_keys=True, separators=(",", ":"), default=str).encode("utf-8")
    return hashlib.sha256(payload).hexdigest()


def stable_hash(value: Mapping[str, Any]) -> str:
    return stable_parameters_hash(value)
