"""Authoritative saved-run read boundary shared by dashboard and D evidence reads."""
from __future__ import annotations

from typing import Any, Mapping

from fastapi import HTTPException

SAFE_FIELDS = {
    "run_id",
    "tenant",
    "vcpps",
    "stream",
    "goals",
    "horizon",
    "sku",
    "sku_mode",
    "sku_values",
    "target_skus",
    "selected_descriptive_models",
    "agentic_enabled",
    "time_window",
    "created_at",
    "run_compute_status",
    "workflowScopeProcessAreaIds",
    "workflowScopeMachineIds",
    "workflowScopeMachineScopeKeys",
    "workflowScopeFocusedMachineId",
    "workflowScopeFocusedMachineScopeKey",
}

_TRUSTED_TENANT_SOURCES = {
    "token_claim",
    "vcpps_api_subscription_tenant",
    "vcpps_api_company",
}


def authorize_run_read(
    store: Any,
    listing_builder: Any,
    run_id: str,
    tenant: str | None,
    user: str | None,
    requested_tenant: str | None = None,
    requested_vcpps: str | None = None,
) -> dict[str, Any]:
    if not isinstance(tenant, str) or not tenant.strip() or not isinstance(user, str) or not user.strip():
        raise HTTPException(status_code=401, detail="Verified host identity is required")
    record, backend, _status, warnings = store.get_session(run_id)
    if backend != "mongodb" or warnings:
        raise HTTPException(status_code=503, detail="Authoritative run context unavailable")
    if record is None:
        raise HTTPException(status_code=404, detail="Run not found")
    if record.get("tenant") != tenant or not record.get("vcpps"):
        raise HTTPException(status_code=403, detail="Run scope unauthorized")
    if (requested_tenant and requested_tenant != tenant) or (
        requested_vcpps and requested_vcpps != record["vcpps"]
    ):
        raise HTTPException(status_code=403, detail="Run scope unauthorized")
    listing = listing_builder(tenant)
    listing = listing.model_dump() if hasattr(listing, "model_dump") else listing
    if not isinstance(listing, dict) or listing.get("source") != "live" or not isinstance(listing.get("items"), list):
        raise HTTPException(status_code=503, detail="Live membership unavailable")
    if any(not isinstance(row, dict) or not row.get("id") or not row.get("tenant_id") for row in listing["items"]):
        raise HTTPException(status_code=503, detail="Live membership unavailable")
    if not any(row["id"] == record["vcpps"] and row["tenant_id"] == tenant for row in listing["items"]):
        raise HTTPException(status_code=403, detail="Run scope unauthorized")
    result = {key: value for key, value in record.items() if key in SAFE_FIELDS}
    job = record.get("run_compute_job") or {}
    if record.get("pending_scope_recompute"):
        result["run_compute_status"] = "scope_recompute_pending"
    elif isinstance(job, dict) and job.get("status"):
        result["run_compute_status"] = job["status"]
    return result


def resolve_run_identity(session_builder: Any, headers: Mapping[str, str]) -> tuple[str, str]:
    """Resolve existing host session; never treat browser X-TAAIB fields as identity."""
    tenant, user, _session = resolve_session(session_builder, headers)
    return tenant, user


def resolve_session(session_builder: Any, headers: Mapping[str, str]) -> tuple[str, str, dict[str, Any]]:
    """Tenant, user and the full session resolved by ws-a from the forwarded identity headers."""
    normalized_headers = {str(key).lower(): str(value) for key, value in headers.items()}
    forwarded = {
        key: value
        for key, value in normalized_headers.items()
        if key in {"authorization", "x-forwarded-email", "x-forwarded-preferred-username"} and value.strip()
    }
    if not forwarded:
        raise HTTPException(status_code=401, detail="Verified host session is required")
    try:
        session = session_builder(
            authorization=forwarded.get("authorization"),
            x_forwarded_user=None,
            x_forwarded_email=forwarded.get("x-forwarded-email"),
            x_forwarded_preferred_username=forwarded.get("x-forwarded-preferred-username"),
            x_taaib_tenant_id=None,
            x_taaib_user_id=None,
        )
    except HTTPException:
        # A refusal from ws-a (for example a token from a client that is not allowed) stays a refusal.
        raise
    except Exception as exc:
        raise HTTPException(status_code=503, detail="Host session unavailable") from exc
    if not isinstance(session, dict) or session.get("authenticated") is not True:
        raise HTTPException(status_code=401, detail="Verified host session is required")

    def _identifier(*values: Any) -> str | None:
        return next((value.strip() for value in values if isinstance(value, str) and value.strip()), None)

    tenant = _identifier(session.get("tenantId"), session.get("companyId"))
    user = _identifier(session.get("userId"), session.get("userUsername"), session.get("email"))
    if session.get("tenantSource") not in _TRUSTED_TENANT_SOURCES or not tenant or not user:
        raise HTTPException(status_code=403, detail="Host session scope unauthorized")
    # Private hops supply these assertions; public callers cannot override the session.
    for header, expected in (("x-taaib-tenant-id", tenant), ("x-taaib-user-id", user)):
        supplied = normalized_headers.get(header)
        if supplied and supplied != expected:
            raise HTTPException(status_code=403, detail="Host identity assertion mismatch")
    return tenant, user, session
