"""Verify software composition license inventory leaves zero UNKNOWN entries."""
from __future__ import annotations

import csv
import importlib.util
from pathlib import Path

HERE = Path(__file__).resolve().parent
SPEC = importlib.util.spec_from_file_location("track1_inventory_licenses", HERE.parent / "inventory_licenses.py")
MOD = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(MOD)


def test_inventory_resolves_all_declared_component_licenses():
    rows = MOD.inventory()
    assert len(rows) >= 40
    unknown = [row for row in rows if row[5] == "UNKNOWN"]
    assert unknown == [], f"Unexpected UNKNOWN license rows: {unknown}"


def test_committed_license_inventory_csv_has_zero_unknown_rows():
    csv_path = HERE.parent / "license-inventory.csv"
    assert csv_path.exists()
    with csv_path.open("r", encoding="utf-8", newline="") as f:
        reader = list(csv.DictReader(f))
    assert len(reader) >= 40
    unknown = [row for row in reader if row["license_metadata"] == "UNKNOWN"]
    assert unknown == [], f"Committed CSV still has UNKNOWN rows: {unknown}"

