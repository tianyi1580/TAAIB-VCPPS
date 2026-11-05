"""Read selected saved-run outputs through ws-a; never initiate computation."""
from __future__ import annotations
import json
import os
from urllib.parse import quote
import httpx
from taaib_workbench.adapters.descriptive_ai import DescriptiveAIAdapter
from taaib_workbench.adapters.transport import HttpJsonTransport
from taaib_workbench.core.ids import new_evidence_id, new_trace_id
from taaib_workbench.domain.models import EvidenceEnvelope, SourceTrace, SourceAvailability, utc_now
from taaib_workbench.normalization.base import _parse_dt


class SavedRunDescriptiveAdapter(DescriptiveAIAdapter):
    def __init__(self, client=None):
        super().__init__(transport=HttpJsonTransport(), base_url=os.getenv("WS_A_BASE_URL", "http://ws-a:8000"))
        self.client = client

    async def _get(self, client, path, context, actor, params=None):
        from taaib_workbench.integration.ws_a_security import current_host_headers
        headers = {**(current_host_headers.get() or {}), "X-TAAIB-Tenant-ID": context.tenant_id,
                   "X-TAAIB-User-ID": actor.user_id or ""}
        response = await client.get(self.base_url.rstrip("/") + path,
            params=params or {}, headers=headers, timeout=10, follow_redirects=False)
        response.raise_for_status()
        payload = response.json()
        if not isinstance(payload, dict):
            raise ValueError("D_INVALID_RESPONSE")
        return payload

    async def _context(self, client, context, actor):
        if not context.run_id or not actor.user_id:
            raise ValueError("D_SAVED_RUN_REQUIRED")
        saved = await self._get(client, "/internal/workbench/runs/" + quote(context.run_id, safe="") + "/context", context, actor)
        if (saved.get("tenant"), saved.get("vcpps"), saved.get("run_id")) != (context.tenant_id, context.vcpps_id, context.run_id):
            raise ValueError("D_RUN_SCOPE_MISMATCH")
        if not saved.get("stream") or not saved.get("horizon") or not saved.get("goals") or saved.get("sku_mode") not in {"single", "family", "all"}:
            raise ValueError("D_SAVED_SCOPE_INCOMPLETE")
        if saved["sku_mode"] != "all" and not (saved.get("sku_values") or saved.get("sku")):
            raise ValueError("D_SKU_SCOPE_INCOMPLETE")
        window = saved.get("time_window") or {}
        if context.time_window:
            for expected, key in [(context.time_window.start, "start_utc"), (context.time_window.end, "end_utc")]:
                if expected and _parse_dt(window.get(key)) != expected:
                    raise ValueError("D_RUN_WINDOW_MISMATCH")
        return saved

    async def health(self, context, actor):
        try:
            if self.client:
                await self._context(self.client, context, actor)
            else:
                async with httpx.AsyncClient(trust_env=False) as client:
                    await self._context(client, context, actor)
            return SourceAvailability(source=self.source, available=True, configured=True,
                eligible="eligible", lifecycle_state="ready", capabilities=self.CAPABILITIES)
        except (httpx.HTTPError, ValueError):
            return SourceAvailability(source=self.source, available=False, configured=True,
                eligible="unknown", lifecycle_state="unavailable", capabilities=self.CAPABILITIES,
                health_message="Saved-run context is unavailable or unauthorized")

    async def invoke(self, *, capability, context, actor, parameters, correlation_id):
        trace = SourceTrace(trace_id=new_trace_id(), correlation_id=correlation_id, source=self.source,
            capability=capability, action="invoke", status="unavailable", endpoint_or_tool="ws-a:saved-run-evidence")
        try:
            if capability not in self.CAPABILITIES:
                raise ValueError("D_CAPABILITY_NOT_BOUND")
            if self.client:
                evidence = await self._read(self.client, capability, context, actor, correlation_id)
            else:
                async with httpx.AsyncClient(trust_env=False) as client:
                    evidence = await self._read(client, capability, context, actor, correlation_id)
            trace.status = "success" if evidence else "no_data"
            trace.record_count = len(evidence)
            return evidence, trace
        except (httpx.HTTPError, ValueError, TypeError, KeyError):
            trace.error_code = "D_SAVED_EVIDENCE_UNAVAILABLE"
            trace.safe_message = "Selected-run evidence is missing, unavailable or unauthorized"
            return [], trace
        finally:
            trace.finished_at = utc_now()

    async def _read(self, client, capability, context, actor, correlation_id):
        saved = await self._context(client, context, actor)
        if saved.get("run_compute_status") not in (None, "completed"):
            return []
        models = saved.get("selected_descriptive_models") or []
        params = {"tenantId": context.tenant_id, "vcppsId": context.vcpps_id, "runId": context.run_id,
            "streamId": saved.get("stream"), "horizon": saved.get("horizon"), "skuMode": saved.get("sku_mode"),
            "skuValues": ",".join(saved.get("sku_values") or []), "sku": saved.get("sku") or "",
            "selectedDescriptiveModels": ",".join(models), "refresh": "false", "evidenceOnly": "true"}
        for field, query in (("workflowScopeProcessAreaIds", "workflowProcessAreaIds"),
                             ("workflowScopeMachineIds", "workflowMachineIds"),
                             ("workflowScopeMachineScopeKeys", "workflowMachineScopeKeys")):
            if field in saved:
                params[query] = ",".join(saved[field] or [])
        dashboard = await self._get(client, "/api/dashboard", context, actor, {k:v for k,v in params.items() if v is not None})
        meta = dashboard.get("meta") or {}
        if (meta.get("served_from_previous_successful_run") or meta.get("run_compute_in_progress")
                or meta.get("run_compute_partial") or meta.get("run_compute_fallback")):
            raise ValueError("D_RUN_NOT_COMPLETE")
        pipeline = None
        try:
            pipeline = await self._get(client, "/api/run-pipeline", context, actor,
                {"runId": context.run_id, "tenantId": context.tenant_id, "vcppsId": context.vcpps_id})
        except httpx.HTTPStatusError as exc:
            if exc.response.status_code not in {404, 503}:
                raise
        if pipeline and (pipeline.get("tenant"), pipeline.get("vcpps"), pipeline.get("run_id")) != (context.tenant_id, context.vcpps_id, context.run_id):
            raise ValueError("D_PIPELINE_SCOPE_MISMATCH")
        if meta.get("scope_validation_status") not in (None, "ok"):
            raise ValueError("D_SCOPE_VALIDATION_FAILED")
        gold = pipeline.get("gold", {}) if pipeline else {}
        scope_contract = gold.get("scope_contract") or meta.get("scope_contract") or {}
        for key, expected in (("tenant", context.tenant_id), ("vcpps", context.vcpps_id),
                              ("stream", saved.get("stream")), ("horizon", saved.get("horizon")), ("sku_mode", saved.get("sku_mode"))):
            if key in scope_contract and scope_contract[key] != expected:
                raise ValueError("D_OUTPUT_SCOPE_MISMATCH")
        if "sku_values" in scope_contract and set(scope_contract["sku_values"]) != set(saved.get("sku_values") or []):
            raise ValueError("D_OUTPUT_SKU_MISMATCH")
        if "goals" in scope_contract and set(scope_contract["goals"]) != set(saved.get("goals") or []):
            raise ValueError("D_OUTPUT_GOALS_MISMATCH")
        artifacts = gold.get("grasp_rl_artifacts") if pipeline else meta.get("grasp_rl_artifacts")
        data = {"run_id": context.run_id, "goals": saved.get("goals", []), "stream": saved.get("stream"),
            "horizon": saved.get("horizon"), "sku_mode": saved.get("sku_mode"), "sku_values": saved.get("sku_values", []),
            "selected_descriptive_models": models, "model_execution_status": meta.get("model_execution_status", {}),
            "provenance": "run_pipeline_layers.gold" if pipeline else "run_dashboard_outputs.payload.meta"}
        if capability in {"rank_constraints", "evaluate_alternatives"}:
            if not isinstance(artifacts, dict) or artifacts.get("status") != "available":
                return []
            keys = ("feature_importance", "policy_candidates", "selected_policy", "optimization_loop", "control_mode", "evidence")
            data["grasp_rl_artifacts"] = {k: artifacts[k] for k in keys if k in artifacts}
            if capability == "evaluate_alternatives" and not artifacts.get("policy_candidates"):
                return []
        else:
            available = False
            for model, fields, status_key in [
                ("anomaly_detection", ("zoneStatus", "insight"), "live_anomaly_model"),
                ("forecasting", ("forecast",), "live_forecast_model"),
                ("predictive_maintenance", ("maintenance",), "live_pdm_model")]:
                status = gold.get(status_key) or {}
                if model in models and meta.get("model_execution_status", {}).get(model) == "executed" and status.get("status") == "ok":
                    available = True
                    data[model] = {key: dashboard[key] for key in fields if dashboard.get(key) is not None}
            if capability == "diagnose_deviation" and isinstance(artifacts, dict) and artifacts.get("status") == "available":
                data["grasp_rl_artifacts"] = artifacts
                available = True
            if not available:
                return []
        observed = _parse_dt(pipeline.get("updated_at") if pipeline else meta.get("evidence_saved_at"))
        if observed is None or observed.tzinfo is None:
            raise ValueError("D_PROVENANCE_TIME_REQUIRED")
        return [EvidenceEnvelope(evidence_id=new_evidence_id(), correlation_id=correlation_id,
            source=self.source, capability=capability, source_ref="run:" + context.run_id, source_record_id=context.run_id,
            context=context, freshness_class="cached", observed_at=observed,
            data_age_seconds=max(0, (utc_now()-observed).total_seconds()), eligibility="eligible",
            summary=json.dumps(data, ensure_ascii=False), structured_data=data)]
