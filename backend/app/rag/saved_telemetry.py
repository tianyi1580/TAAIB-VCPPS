"""Authenticated saved-window tool for the existing Agentic Helpers registry."""
from __future__ import annotations

from datetime import datetime, timezone
import os
from typing import Literal
from urllib.parse import urlsplit

import httpx
from fastapi import HTTPException
from pydantic import AwareDatetime, BaseModel, ConfigDict, Field

from ..telemetry_evidence import TelemetryEvidenceContext
from .agentic_helpers import Helper


class SavedSeries(BaseModel):
    model_config = ConfigDict(allow_inf_nan=False)
    id: str = Field(min_length=1, pattern=r"\S")
    signal_id: str = Field(min_length=1, pattern=r"\S")
    signal_type: Literal["sensor", "actuator"]
    process_area_id: str | None = None
    machine_id: str | None = None
    machine_name: str | None = None
    points: int = Field(gt=0, strict=True)
    min: float = Field(strict=True)
    max: float = Field(strict=True)
    mean: float = Field(strict=True)
    unit: None = None  # The source has no established engineering-unit mapping.
    first_observed_at: AwareDatetime
    observed_at: AwareDatetime


class SavedTelemetryPacket(BaseModel):
    model_config = ConfigDict(allow_inf_nan=False)
    context: TelemetryEvidenceContext
    source: Literal["timescale"]
    source_ref: Literal["sensor_telemetry"]
    status: Literal["returned", "no_data"]
    items: list[SavedSeries] = Field(max_length=50)
    truncated: bool = Field(strict=True)
    freshness_limit_seconds: float = Field(gt=0, strict=True)
    scope: dict[str, list[str]]

    def gaps(self) -> list[str]:
        now = datetime.now(timezone.utc)
        gaps = []
        if not self.items:
            gaps.append("TELEMETRY_NO_DATA")
        if self.truncated:
            gaps.append("TELEMETRY_SERIES_LIMIT")
        if any((now - item.observed_at).total_seconds() > self.freshness_limit_seconds for item in self.items):
            gaps.append("STALE_TELEMETRY")
        if self.items:
            gaps.append("TELEMETRY_UNIT_UNKNOWN")
        return gaps

    def evidence_lines(self) -> list[str]:
        return [
            f"{item.process_area_id or '?'} / {item.machine_id or '?'} / {item.signal_type} {item.signal_id}: "
            f"{item.points} readings, min {item.min}, max {item.max}, mean {item.mean}; "
            f"observed {item.observed_at.isoformat()}, units unknown; source timescale:sensor_telemetry / {item.id}"
            for item in self.items
        ]


class SavedTelemetryHelper(Helper):
    """No identity or credentials are retained on this shared tool instance."""

    def __init__(self, *, base_url: str | None = None, client: httpx.AsyncClient | None = None):
        self.base_url = (base_url or os.getenv("WS_A_BASE_URL", "http://ws-a:8000")).rstrip("/")
        url = urlsplit(self.base_url)
        if (url.scheme not in {"http", "https"} or not url.hostname or url.username or url.password
                or url.query or url.fragment):
            raise ValueError("WS_A_BASE_URL must be a credential-free HTTP(S) service URL")
        self.client = client

    async def call(self, *, context: dict, identity_headers: dict) -> SavedTelemetryPacket:
        try:
            selected = TelemetryEvidenceContext.model_validate(context)
        except ValueError as exc:
            raise HTTPException(422, detail="TELEMETRY_WORKFLOW_REQUIRED") from exc
        headers = {key.lower(): value for key, value in identity_headers.items()
                   if key.lower() in {"authorization", "x-forwarded-email", "x-forwarded-preferred-username"}
                   and isinstance(value, str) and value.strip()}
        if not headers:
            raise HTTPException(401, detail="IDENTITY_UNAUTHORIZED")
        try:
            kwargs = dict(json={"context": selected.model_dump(mode="json")}, headers=headers,
                          timeout=15.0, follow_redirects=False)
            if self.client is None:
                async with httpx.AsyncClient(trust_env=False) as client:
                    response = await client.post(self.base_url + "/api/telemetry-evidence", **kwargs)
            else:
                response = await self.client.post(self.base_url + "/api/telemetry-evidence", **kwargs)
        except httpx.HTTPError as exc:
            raise HTTPException(503, detail="TELEMETRY_READ_UNAVAILABLE") from exc
        if response.status_code != 200:
            code = response.status_code if response.status_code in {401, 403, 404, 409, 422} else 503
            raise HTTPException(code, detail=f"SAVED_TELEMETRY_HTTP_{code}")
        try:
            packet = SavedTelemetryPacket.model_validate(response.json())
            now = datetime.now(timezone.utc)
            if packet.context != selected or (packet.status == "no_data") != (not packet.items):
                raise ValueError("Source scope/status mismatch")
            if any(not selected.time_window.start <= item.first_observed_at <= item.observed_at <= selected.time_window.end
                   or item.observed_at > now or not item.min <= item.mean <= item.max for item in packet.items):
                raise ValueError("Invalid observation")
            keys = [(item.process_area_id, item.machine_id, item.signal_type, item.signal_id) for item in packet.items]
            if len(keys) != len(set(keys)) or len({item.id for item in packet.items}) != len(packet.items):
                raise ValueError("Duplicate series identity")
            if any(not value.strip() for values in packet.scope.values() for value in values):
                raise ValueError("Invalid saved scope")
            return packet
        except (ValueError, TypeError, KeyError) as exc:
            raise HTTPException(502, detail="TELEMETRY_INVALID_EVIDENCE") from exc
