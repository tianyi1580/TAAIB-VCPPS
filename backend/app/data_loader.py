"""
data_loader.py
Reads retained local fallback payload files from backend/demo_data/.
"""
import json
import pathlib
import re
from typing import Any, Dict

# ─── Paths ────────────────────────────────────────────────────────────────────
# Resolve to absolute path so loading works regardless of process cwd (e.g. when run via npm run dev:full).
_DATA_DIR = (pathlib.Path(__file__).resolve().parent.parent / "demo_data")


# ─── Loaders ─────────────────────────────────────────────────────────────────


def load_behavior_profiles() -> Dict[str, Any]:
    """Behavior profile data: per-asset learned behavioral signatures."""
    path = _DATA_DIR / "behavior_profiles.json"
    if not path.exists():
        return {"profiles": [], "generatedUtc": "", "modelVersion": "", "source": ""}
    with open(path, "r", encoding="utf-8") as f:
        return json.load(f)


def _parse_jsonish_object(raw_text: str) -> Dict[str, Any]:
    """Parses Mongo-shell style object literal content into a Python dict."""
    normalized = re.sub(r"ObjectId\('\s*([^']+?)\s*'\)", r"'\1'", raw_text)
    normalized = re.sub(r"([\{,]\s*)([A-Za-z_][A-Za-z0-9_]*)(\s*:)", r'\1"\2"\3', normalized)
    normalized = re.sub(r"'([^'\\]*(?:\\.[^'\\]*)*)'", lambda m: '"' + m.group(1).replace('"', '\\"') + '"', normalized)
    normalized = re.sub(r",\s*([}\]])", r"\1", normalized)
    return json.loads(normalized)


def load_vcpps_sample() -> Dict[str, Any]:
    """Loads local vCPPS sample payload from demo_data, tolerating json-ish export format."""
    path = _DATA_DIR / "vcpps_sample.json"
    with open(path, "r", encoding="utf-8") as f:
        raw = f.read()

    try:
        return json.loads(raw)
    except json.JSONDecodeError:
        return _parse_jsonish_object(raw)
