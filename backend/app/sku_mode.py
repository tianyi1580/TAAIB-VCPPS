from __future__ import annotations

from typing import Any, Dict, Iterable, List, Tuple


ALLOWED_SKU_MODES: tuple[str, ...] = ("single", "family", "all")


def normalize_sku_values(values: Iterable[Any] | None, fallback_sku: Any = None) -> List[str]:
    out: List[str] = []
    for raw in values or []:
        token = str(raw or "").strip()
        if token and token not in out:
            out.append(token)
    if not out:
        fallback = str(fallback_sku or "").strip()
        if fallback:
            out.append(fallback)
    return out


def resolve_sku_mode(raw_mode: Any, sku_values: Iterable[Any] | None) -> Tuple[str, Dict[str, Any]]:
    values = normalize_sku_values(sku_values)
    received = str(raw_mode or "").strip().lower()
    if not received:
        received = "single"

    legacy_mapped = False
    mapping_note = ""
    if received == "multi":
        legacy_mapped = True
        # Legacy "multi" represented an explicit SKU-set selection.
        # Resolve it to exact-set filtering under "single" semantics.
        received = "single" if values else "all"
        mapping_note = "legacy_multi_mapped_to_supported_mode"

    if received not in ALLOWED_SKU_MODES:
        allowed_csv = ",".join(ALLOWED_SKU_MODES)
        raise ValueError(
            f"received sku_mode='{raw_mode}' is invalid; allowed values are [{allowed_csv}] "
            f"with selected sku_values={values}"
        )

    info = {
        "received_sku_mode": str(raw_mode or "").strip() or None,
        "resolved_sku_mode": received,
        "allowed_sku_modes": list(ALLOWED_SKU_MODES),
        "sku_values": values,
        "legacy_mapped": legacy_mapped,
        "mapping_note": mapping_note or None,
    }
    return received, info
