"""Authoritative saved-run read boundary shared by dashboard and D evidence reads."""
from fastapi import HTTPException

SAFE_FIELDS = {"run_id", "tenant", "vcpps", "stream", "goals", "horizon", "sku", "sku_mode", "sku_values",
    "target_skus", "selected_descriptive_models", "agentic_enabled", "time_window", "created_at",
    "run_compute_status", "workflowScopeProcessAreaIds", "workflowScopeMachineIds", "workflowScopeMachineScopeKeys",
    "workflowScopeFocusedMachineId", "workflowScopeFocusedMachineScopeKey"}

def authorize_run_read(store, listing_builder, run_id, tenant, user, requested_tenant=None, requested_vcpps=None):
    if not isinstance(tenant, str) or not tenant.strip() or not isinstance(user, str) or not user.strip():
        raise HTTPException(401, "Verified host identity is required")
    record, backend, status, warnings = store.get_session(run_id)
    if backend != "mongodb" or warnings:
        raise HTTPException(503, "Authoritative run context unavailable")
    if record is None:
        raise HTTPException(404, "Run not found")
    if record.get("tenant") != tenant or not record.get("vcpps"):
        raise HTTPException(403, "Run scope unauthorized")
    if (requested_tenant and requested_tenant != tenant) or (requested_vcpps and requested_vcpps != record["vcpps"]):
        raise HTTPException(403, "Run scope unauthorized")
    listing = listing_builder(tenant)
    listing = listing.model_dump() if hasattr(listing, "model_dump") else listing
    if not isinstance(listing, dict) or listing.get("source") != "live" or not isinstance(listing.get("items"), list):
        raise HTTPException(503, "Live membership unavailable")
    if any(not isinstance(row, dict) or not row.get("id") or not row.get("tenant_id") for row in listing["items"]):
        raise HTTPException(503, "Live membership unavailable")
    if not any(row["id"] == record["vcpps"] and row["tenant_id"] == tenant for row in listing["items"]):
        raise HTTPException(403, "Run scope unauthorized")
    result = {key: value for key, value in record.items() if key in SAFE_FIELDS}
    job = record.get("run_compute_job") or {}
    if record.get("pending_scope_recompute"):
        result["run_compute_status"] = "scope_recompute_pending"
    elif isinstance(job, dict) and job.get("status"):
        result["run_compute_status"] = job["status"]
    return result


def resolve_run_identity(session_builder, headers):
    """Resolve existing host session; never treat browser X-TAAIB fields as identity."""
    forwarded = {key.lower(): value for key,value in headers.items() if key.lower() in {
        "authorization", "x-forwarded-email", "x-forwarded-preferred-username"} and value.strip()}
    if not forwarded:
        raise HTTPException(401, "Verified host session is required")
    try:
        session = session_builder(authorization=forwarded.get("authorization"), x_forwarded_user=None,
            x_forwarded_email=forwarded.get("x-forwarded-email"),
            x_forwarded_preferred_username=forwarded.get("x-forwarded-preferred-username"),
            x_taaib_tenant_id=None, x_taaib_user_id=None)
    except Exception as exc:
        raise HTTPException(503, "Host session unavailable") from exc
    if not isinstance(session, dict) or session.get("authenticated") is not True:
        raise HTTPException(401, "Verified host session is required")
    def identifier(*values):
        return next((value.strip() for value in values if isinstance(value,str) and value.strip()),None)
    tenant = identifier(session.get("tenantId"),session.get("companyId"))
    user = identifier(session.get("userId"),session.get("userUsername"),session.get("email"))
    if session.get("tenantSource") not in {"token_claim", "vcpps_api_subscription_tenant", "vcpps_api_company"} or not tenant or not user:
        raise HTTPException(403, "Host session scope unauthorized")
    # Private hops supply these assertions; public callers cannot override the session.
    for header,value in (("x-taaib-tenant-id",tenant),("x-taaib-user-id",user)):
        supplied = headers.get(header)
        if supplied and supplied != value:
            raise HTTPException(403, "Host identity assertion mismatch")
    return tenant,user
