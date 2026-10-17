"""Chunk a Timescale read by machine without deciding which rows are kept.

An empty machine list means the caller has not narrowed the plant. A non-empty
list is the hierarchy selection and is the only machine filter.
"""

from __future__ import annotations

from typing import Any, Dict, List, Optional, Sequence


def dedupe_ids(ids: Sequence[str]) -> List[str]:
    clean: List[str] = []
    seen: set[str] = set()
    for raw in ids:
        item = str(raw or "").strip()
        if not item or item in seen:
            continue
        seen.add(item)
        clean.append(item)
    return clean


def chunk_ids(ids: Sequence[str], size: int) -> List[List[str]]:
    clean = dedupe_ids(ids)
    width = max(1, int(size))
    return [clean[index : index + width] for index in range(0, len(clean), width)]


def machine_id_predicate(machine_ids: Sequence[str]) -> tuple[str, List[str]]:
    """Placeholder IN-list. Identifiers are parameters, not pasted into SQL."""
    ids = dedupe_ids(machine_ids)
    if not ids:
        return "", []
    placeholders = ", ".join(["%s"] * len(ids))
    return f"machine_id IN ({placeholders})", ids


def machine_ids_from_context(context: Optional[Dict[str, Any]]) -> List[str]:
    """Machine ids stored on a modeling context. Empty means the whole plant."""
    ctx = context or {}
    scope = ctx.get("workflowScope") if isinstance(ctx.get("workflowScope"), dict) else {}
    raw_ids = ctx.get("workflowScopeMachineIds") or scope.get("selectedMachineIds") or []
    raw_keys = ctx.get("workflowScopeMachineScopeKeys") or scope.get("selectedMachineScopeKeys") or []
    if isinstance(raw_ids, str):
        raw_ids = [part for part in raw_ids.split(",") if part.strip()]
    if isinstance(raw_keys, str):
        raw_keys = [part for part in raw_keys.split(",") if part.strip()]
    collected: List[str] = []
    if isinstance(raw_ids, list):
        collected.extend(str(item) for item in raw_ids)
    if isinstance(raw_keys, list):
        for item in raw_keys:
            raw = str(item or "").strip()
            if "::" not in raw:
                continue
            collected.append(raw)
    # Cards may send area::bare or area::area::bare; Timescale uses the bare id.
    bare = [
        (str(item).split("::")[-1] if "::" in str(item) else str(item)).strip()
        for item in collected
        if str(item).strip()
    ]
    return dedupe_ids(bare)
