"""Display labels for plant assets: the friendly name with the ID next to it."""
from __future__ import annotations

import re
from typing import Any


def _token(value: str) -> str:
    return re.sub(r"[^a-z0-9]+", "", value.lower())


def asset_display_label(name: Any, asset_id: Any, fallback: str = "") -> str:
    """Return "Name (ID)", or whichever of the two exists.

    When the name is only the ID written differently, the ID is returned as it is.
    """
    text_name = str(name or "").strip()
    text_id = str(asset_id or "").strip()
    if not text_name:
        return text_id or fallback
    if not text_id:
        return text_name
    name_token, id_token = _token(text_name), _token(text_id)
    if id_token and name_token == id_token:
        return text_id
    if not id_token or text_name.endswith(f"({text_id})"):
        return text_name
    return f"{text_name} ({text_id})"
