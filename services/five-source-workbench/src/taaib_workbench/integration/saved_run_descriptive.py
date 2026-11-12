"""Read selected saved-run Descriptive AI & GRASP+RL outputs through ws-a; never initiate computation."""
from __future__ import annotations

import os
import time
from typing import Any
from urllib.parse import quote

import httpx

from taaib_workbench.adapters.descriptive_ai import DescriptiveAIAdapter
from taaib_workbench.adapters.transport import HttpJsonTransport
from taaib_workbench.core.hashing import stable_hash
from taaib_workbench.core.ids import new_evidence_id, new_trace_id
from taaib_workbench.domain.enums import EligibilityState, FreshnessClass, SourceLifecycleState
from taaib_workbench.domain.models import (
    ActorContext,
    Citation,
    ContextSpine,
    EvidenceEnvelope,
    SourceAvailability,
    SourceTrace,
    utc_now,
)
from taaib_workbench.integration.ws_a_security import HostAccessError, SessionActor, WsASecurity
from taaib_workbench.normalization.base import _parse_dt


def _compact_forecast_block(forecast: Any, provenance_mode: str) -> dict[str, Any]:
    if not isinstance(forecast, dict):
        return {"provenanceMode": provenance_mode}
    keep_keys = (
        "summary",
        "metricLabel",
        "unit",
        "avgActual",
        "avgPredicted",
        "avgResidual",
        "trend",
        "horizon",
        "horizonLabel",
        "forecastStartsUtc",
        "confidenceScore",
        "stepSeconds",
        "historyPoints",
        "futurePoints",
        "provenanceMode",
        "provenanceLabel",
    )
    compact = {key: forecast[key] for key in keep_keys if key in forecast}
    compact.setdefault("provenanceMode", provenance_mode)
    points = forecast.get("points")
    if isinstance(points, list):
        compact["points_sample"] = points[-8:] if len(points) > 8 else list(points)
    return compact


def _summarize_descriptive_data(
    *,
    run_id: str,
    capability: str,
    data: dict[str, Any],
    provenance_modes: dict[str, str],
) -> str:
    parts = [f"Saved descriptive run {run_id} ({data.get('provenance')}, capability={capability}):"]
    if "anomaly_detection" in data:
        anom = data["anomaly_detection"]
        insight = anom.get("insight") if isinstance(anom.get("insight"), dict) else {}
        zones = anom.get("zoneStatus") if isinstance(anom.get("zoneStatus"), list) else []
        severe_zones = [
            str(z.get("zoneName") or z.get("zoneId") or "zone")
            for z in zones
            if isinstance(z, dict) and str(z.get("severity") or "").lower() in {"high", "critical"}
        ]
        anom_mode = provenance_modes.get("anomaly_detection", "validated_model_artifact")
        summary_txt = str(insight.get("summary") or "").strip()
        zone_txt = f" high/critical zones={','.join(severe_zones[:4])}" if severe_zones else f" zones={len(zones)}"
        parts.append(
            f"Anomaly detection ({anom_mode}): {summary_txt or 'scored saved window'};{zone_txt}."
        )
    if "forecasting" in data:
        fc = data["forecasting"].get("forecast") if isinstance(data["forecasting"].get("forecast"), dict) else {}
        fc_mode = provenance_modes.get("forecasting", "runtime_trained_baseline")
        parts.append(
            f"Forecasting ({fc_mode}): trend={fc.get('trend', 'uncertain')}, "
            f"avgActual={fc.get('avgActual', 0.0)}, avgPredicted={fc.get('avgPredicted', 0.0)} "
            f"{fc.get('unit') or 'units/hr'} ({fc.get('summary') or 'saved forecast'})."
        )
    if "predictive_maintenance" in data:
        pdm_items = (
            data["predictive_maintenance"].get("maintenance")
            if isinstance(data["predictive_maintenance"].get("maintenance"), list)
            else []
        )
        pdm_mode = provenance_modes.get("predictive_maintenance", "validated_model_artifact")
        if pdm_items and isinstance(pdm_items[0], dict):
            top = pdm_items[0]
            parts.append(
                f"Predictive maintenance ({pdm_mode}): {len(pdm_items)} asset(s), "
                f"lowest health {top.get('assetId')}={top.get('healthScore')} (RUL {top.get('rulHours')}h)."
            )
        else:
            parts.append(f"Predictive maintenance ({pdm_mode}): {len(pdm_items)} asset(s) scored.")
    if "grasp_rl_artifacts" in data:
        grasp = data["grasp_rl_artifacts"] if isinstance(data["grasp_rl_artifacts"], dict) else {}
        grasp_mode = provenance_modes.get("grasp_rl_artifacts", "rule_based_heuristic")
        regime = (
            grasp.get("regime_segmentation", {}).get("current_regime")
            if isinstance(grasp.get("regime_segmentation"), dict)
            else None
        )
        selected = grasp.get("selected_policy") if isinstance(grasp.get("selected_policy"), dict) else {}
        policy_id = selected.get("policy_id") or selected.get("id") or "none"
        candidates = grasp.get("policy_candidates") if isinstance(grasp.get("policy_candidates"), list) else []
        parts.append(
            f"GRASP+RL heuristic context ({grasp_mode}): regime={regime or 'available'}, "
            f"candidates={len(candidates)}, selected_policy={policy_id} (advisory heuristic only)."
        )
    return " ".join(parts)


DEFAULT_DESCRIPTIVE_FRESHNESS_LIMIT_SECONDS = 86400.0


def _env_truthy(name: str, default: bool = False) -> bool:
    raw = os.getenv(name)
    if raw is None:
        return default
    return raw.strip().lower() in {"1", "true", "yes", "on"}


class SavedRunDescriptiveAdapter(DescriptiveAIAdapter):
    """Read-only saved-run adapter for Source D across Anomaly, Forecast, PdM, and GRASP+RL artifacts."""

    def __init__(
        self,
        security_or_client: WsASecurity | httpx.AsyncClient | None = None,
        *,
        client: httpx.AsyncClient | None = None,
        base_url: str | None = None,
        freshness_limit_seconds: float | None = None,
        reject_stale: bool | None = None,
    ) -> None:
        if isinstance(security_or_client, WsASecurity):
            self.security: WsASecurity | None = security_or_client
            self.client: httpx.AsyncClient | None = client
            resolved_base_url = base_url or security_or_client.base_url
        else:
            self.security = None
            self.client = security_or_client if isinstance(security_or_client, httpx.AsyncClient) else client
            resolved_base_url = base_url or os.getenv("WS_A_BASE_URL", "http://ws-a:8000")
        env_limit = os.getenv("TAAIB_DESCRIPTIVE_FRESHNESS_LIMIT_SECONDS")
        self.freshness_limit_seconds: float = (
            float(freshness_limit_seconds)
            if freshness_limit_seconds is not None
            else (float(env_limit) if env_limit not in (None, "") else DEFAULT_DESCRIPTIVE_FRESHNESS_LIMIT_SECONDS)
        )
        self.reject_stale: bool = (
            bool(reject_stale)
            if reject_stale is not None
            else _env_truthy("TAAIB_DESCRIPTIVE_REJECT_STALE", default=False)
        )
        super().__init__(transport=HttpJsonTransport(), base_url=resolved_base_url)

    def _active_endpoint(self) -> tuple[httpx.AsyncClient | None, str]:
        active_client = self.client or (self.security.client if self.security is not None else None)
        active_base_url = (
            self.security.base_url if (self.security is not None and self.security.base_url) else self.base_url
        )
        return active_client, active_base_url.rstrip("/")

    def _build_headers(self, context: ContextSpine, actor: ActorContext) -> dict[str, str]:
        if isinstance(actor, SessionActor):
            if not actor._identity_headers:
                raise HostAccessError(401, "IDENTITY_UNAUTHORIZED")
            return {
                **actor._identity_headers,
                "X-TAAIB-Tenant-ID": context.tenant_id,
                "X-TAAIB-User-ID": actor.user_id or "",
            }
        if self.security is not None:
            raise HostAccessError(401, "IDENTITY_UNAUTHORIZED")
        return {
            "X-TAAIB-Tenant-ID": context.tenant_id,
            "X-TAAIB-User-ID": actor.user_id or "",
        }

    async def _get(
        self,
        client: httpx.AsyncClient,
        base_url: str,
        path: str,
        context: ContextSpine,
        actor: ActorContext,
        params: dict[str, Any] | None = None,
    ) -> dict[str, Any]:
        headers = self._build_headers(context, actor)
        response = await client.get(
            base_url + path,
            params=params or {},
            headers=headers,
            timeout=10.0,
            follow_redirects=False,
        )
        response.raise_for_status()
        payload = response.json()
        if not isinstance(payload, dict):
            raise ValueError("D_INVALID_RESPONSE")
        return payload

    async def _context(
        self,
        client: httpx.AsyncClient,
        base_url: str,
        context: ContextSpine,
        actor: ActorContext,
    ) -> dict[str, Any]:
        if not context.run_id or not actor.user_id:
            raise ValueError("D_SAVED_RUN_REQUIRED")
        if self.security is not None:
            await self.security.assert_context_access(actor, context, "descriptive.read")
        saved = await self._get(
            client,
            base_url,
            "/internal/workbench/runs/" + quote(context.run_id, safe="") + "/context",
            context,
            actor,
        )
        if (saved.get("tenant"), saved.get("vcpps"), saved.get("run_id")) != (
            context.tenant_id,
            context.vcpps_id,
            context.run_id,
        ):
            raise ValueError("D_RUN_SCOPE_MISMATCH")
        if (
            not saved.get("stream")
            or not saved.get("horizon")
            or not saved.get("goals")
            or saved.get("sku_mode") not in {"single", "family", "all"}
        ):
            raise ValueError("D_SAVED_SCOPE_INCOMPLETE")
        if saved["sku_mode"] != "all" and not (saved.get("sku_values") or saved.get("sku")):
            raise ValueError("D_SKU_SCOPE_INCOMPLETE")
        window = saved.get("time_window") or {}
        if context.time_window:
            for expected, key in (
                (context.time_window.start, "start_utc"),
                (context.time_window.end, "end_utc"),
            ):
                if expected and _parse_dt(window.get(key)) != expected:
                    raise ValueError("D_RUN_WINDOW_MISMATCH")
        return saved

    async def health(self, context: ContextSpine, actor: ActorContext) -> SourceAvailability:
        if self.security is not None:
            return SourceAvailability(
                source=self.source,
                configured=True,
                available=True,
                eligible=EligibilityState.UNKNOWN,
                lifecycle_state=SourceLifecycleState.READY,
                capabilities=list(self.CAPABILITIES),
                health_message="Saved-workflow descriptive AI binding installed; runtime read is checked on invocation",
                metadata={"probeMode": "configuration", "requiresSavedRun": True},
            )
        active_client, active_base_url = self._active_endpoint()
        try:
            if active_client is not None:
                await self._context(active_client, active_base_url, context, actor)
            else:
                async with httpx.AsyncClient(trust_env=False) as temp_client:
                    await self._context(temp_client, active_base_url, context, actor)
            return SourceAvailability(
                source=self.source,
                available=True,
                configured=True,
                eligible=EligibilityState.ELIGIBLE,
                lifecycle_state=SourceLifecycleState.READY,
                capabilities=list(self.CAPABILITIES),
            )
        except (httpx.HTTPError, HostAccessError, ValueError):
            return SourceAvailability(
                source=self.source,
                available=False,
                configured=True,
                eligible=EligibilityState.UNKNOWN,
                lifecycle_state=SourceLifecycleState.UNAVAILABLE,
                capabilities=list(self.CAPABILITIES),
                health_message="Saved-run context is unavailable or unauthorized",
            )

    async def invoke(
        self,
        *,
        capability: str,
        context: ContextSpine,
        actor: ActorContext,
        parameters: dict[str, Any],
        correlation_id: str,
    ) -> tuple[list[EvidenceEnvelope], SourceTrace]:
        started = time.perf_counter()
        # Scope is taken strictly from authorized ContextSpine + saved run contract.
        # Caller/Director parameters are intentionally ignored.
        _ = parameters
        trace = SourceTrace(
            trace_id=new_trace_id(),
            correlation_id=correlation_id,
            source=self.source,
            capability=capability,
            action="invoke",
            status="unavailable",
            endpoint_or_tool="ws-a:saved-run-evidence",
            parameters_hash=stable_hash(context.model_dump(mode="json")),
        )
        try:
            if capability not in self.CAPABILITIES:
                raise ValueError("D_CAPABILITY_NOT_BOUND")
            if not context.run_id or not actor.user_id:
                raise ValueError("D_SAVED_RUN_REQUIRED")
            active_client, active_base_url = self._active_endpoint()
            if active_client is not None:
                evidence = await self._read(active_client, active_base_url, capability, context, actor, correlation_id)
            else:
                async with httpx.AsyncClient(trust_env=False) as temp_client:
                    evidence = await self._read(temp_client, active_base_url, capability, context, actor, correlation_id)
            trace.status = "success" if evidence else "no_data"
            trace.record_count = len(evidence)
            trace.freshness_seconds = max((e.data_age_seconds for e in evidence if e.data_age_seconds is not None), default=None)
            return evidence, trace
        except HostAccessError as exc:
            trace.status = "blocked" if exc.status_code in {400, 401, 403, 409, 422} else "unavailable"
            trace.error_code = exc.code
            trace.safe_message = exc.code
            return [], trace
        except ValueError as exc:
            if str(exc) == "D_SAVED_RUN_STALE":
                trace.status = "unavailable"
                trace.error_code = "D_SAVED_RUN_STALE"
                trace.safe_message = (
                    f"Selected saved descriptive run exceeded freshness limit ({int(self.freshness_limit_seconds)}s)"
                )
                return [], trace
            trace.status = "unavailable"
            trace.error_code = "D_SAVED_EVIDENCE_UNAVAILABLE"
            trace.safe_message = "Selected-run evidence is missing, unavailable or unauthorized"
            return [], trace
        except (httpx.HTTPError, TypeError, KeyError):
            trace.status = "unavailable"
            trace.error_code = "D_SAVED_EVIDENCE_UNAVAILABLE"
            trace.safe_message = "Selected-run evidence is missing, unavailable or unauthorized"
            return [], trace
        finally:
            trace.finished_at = utc_now()
            trace.latency_ms = int((time.perf_counter() - started) * 1000)

    async def _read(
        self,
        client: httpx.AsyncClient,
        base_url: str,
        capability: str,
        context: ContextSpine,
        actor: ActorContext,
        correlation_id: str,
    ) -> list[EvidenceEnvelope]:
        saved = await self._context(client, base_url, context, actor)
        if saved.get("run_compute_status") not in (None, "completed"):
            return []
        models = saved.get("selected_descriptive_models") or []
        params: dict[str, Any] = {
            "tenantId": context.tenant_id,
            "vcppsId": context.vcpps_id,
            "runId": context.run_id,
            "streamId": saved.get("stream"),
            "horizon": saved.get("horizon"),
            "skuMode": saved.get("sku_mode"),
            "skuValues": ",".join(saved.get("sku_values") or []),
            "sku": saved.get("sku") or "",
            "selectedDescriptiveModels": ",".join(models),
            "refresh": "false",
            "evidenceOnly": "true",
        }
        for field, query in (
            ("workflowScopeProcessAreaIds", "workflowProcessAreaIds"),
            ("workflowScopeMachineIds", "workflowMachineIds"),
            ("workflowScopeMachineScopeKeys", "workflowMachineScopeKeys"),
        ):
            if field in saved:
                params[query] = ",".join(saved[field] or [])
        dashboard = await self._get(
            client,
            base_url,
            "/api/dashboard",
            context,
            actor,
            {k: v for k, v in params.items() if v is not None},
        )
        meta = dashboard.get("meta") or {}
        if (
            meta.get("served_from_previous_successful_run")
            or meta.get("run_compute_in_progress")
            or meta.get("run_compute_partial")
            or meta.get("run_compute_fallback")
        ):
            raise ValueError("D_RUN_NOT_COMPLETE")
        pipeline = None
        try:
            pipeline = await self._get(
                client,
                base_url,
                "/api/run-pipeline",
                context,
                actor,
                {"runId": context.run_id, "tenantId": context.tenant_id, "vcppsId": context.vcpps_id},
            )
        except httpx.HTTPStatusError as exc:
            if exc.response.status_code not in {404, 503}:
                raise
        if pipeline and (pipeline.get("tenant"), pipeline.get("vcpps"), pipeline.get("run_id")) != (
            context.tenant_id,
            context.vcpps_id,
            context.run_id,
        ):
            raise ValueError("D_PIPELINE_SCOPE_MISMATCH")
        if meta.get("scope_validation_status") not in (None, "ok"):
            raise ValueError("D_SCOPE_VALIDATION_FAILED")
        gold = pipeline.get("gold", {}) if pipeline else {}
        scope_contract = gold.get("scope_contract") or meta.get("scope_contract") or {}
        for key, expected in (
            ("tenant", context.tenant_id),
            ("vcpps", context.vcpps_id),
            ("stream", saved.get("stream")),
            ("horizon", saved.get("horizon")),
            ("sku_mode", saved.get("sku_mode")),
        ):
            if key in scope_contract and scope_contract[key] != expected:
                raise ValueError("D_OUTPUT_SCOPE_MISMATCH")
        if "sku_values" in scope_contract and set(scope_contract["sku_values"]) != set(saved.get("sku_values") or []):
            raise ValueError("D_OUTPUT_SKU_MISMATCH")
        if "goals" in scope_contract and set(scope_contract["goals"]) != set(saved.get("goals") or []):
            raise ValueError("D_OUTPUT_GOALS_MISMATCH")

        artifacts = gold.get("grasp_rl_artifacts") if pipeline else meta.get("grasp_rl_artifacts")
        provenance_modes: dict[str, str] = {}
        data: dict[str, Any] = {
            "tenant_id": context.tenant_id,
            "vcpps_id": context.vcpps_id,
            "run_id": context.run_id,
            "goals": saved.get("goals", []),
            "stream": saved.get("stream"),
            "horizon": saved.get("horizon"),
            "sku_mode": saved.get("sku_mode"),
            "sku_values": saved.get("sku_values", []),
            "selected_descriptive_models": models,
            "model_execution_status": meta.get("model_execution_status", {}),
            "provenance": "run_pipeline_layers.gold" if pipeline else "run_dashboard_outputs.payload.meta",
        }
        if capability in {"rank_constraints", "evaluate_alternatives"}:
            if not isinstance(artifacts, dict) or artifacts.get("status") != "available":
                return []
            grasp_mode = str(
                artifacts.get("provenance_mode")
                or meta.get("grasp_rl_provenance_mode")
                or "rule_based_heuristic"
            )
            provenance_modes["grasp_rl_artifacts"] = grasp_mode
            keys = (
                "provenance_mode",
                "regime_segmentation",
                "feature_importance",
                "policy_candidates",
                "selected_policy",
                "optimization_loop",
                "control_mode",
                "evidence",
            )
            grasp_payload = {k: artifacts[k] for k in keys if k in artifacts}
            grasp_payload.setdefault("provenance_mode", grasp_mode)
            data["grasp_rl_artifacts"] = grasp_payload
            if capability == "evaluate_alternatives" and not artifacts.get("policy_candidates"):
                return []
        else:
            available = False
            default_modes = {
                "anomaly_detection": "validated_model_artifact",
                "forecasting": "runtime_trained_baseline",
                "predictive_maintenance": "validated_model_artifact",
            }
            meta_mode_keys = {
                "anomaly_detection": "anomaly_provenance_mode",
                "forecasting": "forecast_provenance_mode",
                "predictive_maintenance": "pdm_provenance_mode",
            }
            for model, fields, status_key in (
                ("anomaly_detection", ("zoneStatus", "insight"), "live_anomaly_model"),
                ("forecasting", ("forecast",), "live_forecast_model"),
                ("predictive_maintenance", ("maintenance",), "live_pdm_model"),
            ):
                status_obj = gold.get(status_key) or {}
                if (
                    model in models
                    and meta.get("model_execution_status", {}).get(model) == "executed"
                    and status_obj.get("status") == "ok"
                ):
                    available = True
                    mode_val = str(
                        status_obj.get("provenanceMode")
                        or status_obj.get("provenance_mode")
                        or meta.get(meta_mode_keys[model])
                        or default_modes[model]
                    )
                    provenance_modes[model] = mode_val
                    if model == "forecasting":
                        data[model] = {
                            "forecast": _compact_forecast_block(dashboard.get("forecast"), mode_val)
                        }
                    else:
                        data[model] = {
                            key: dashboard[key] for key in fields if dashboard.get(key) is not None
                        }
            if (
                capability == "diagnose_deviation"
                and isinstance(artifacts, dict)
                and artifacts.get("status") == "available"
            ):
                grasp_mode = str(
                    artifacts.get("provenance_mode")
                    or meta.get("grasp_rl_provenance_mode")
                    or "rule_based_heuristic"
                )
                provenance_modes["grasp_rl_artifacts"] = grasp_mode
                grasp_copy = dict(artifacts)
                grasp_copy.setdefault("provenance_mode", grasp_mode)
                data["grasp_rl_artifacts"] = grasp_copy
                available = True
            if not available:
                return []

        unique_modes = list(dict.fromkeys(provenance_modes.values()))
        data["provenance_modes"] = provenance_modes
        data["provenance_mode"] = unique_modes[0] if len(unique_modes) == 1 else "mixed"

        observed = _parse_dt(pipeline.get("updated_at") if pipeline else meta.get("evidence_saved_at"))
        if observed is None or observed.tzinfo is None:
            raise ValueError("D_PROVENANCE_TIME_REQUIRED")
        data_age_seconds = max(0.0, (utc_now() - observed).total_seconds())
        is_stale = data_age_seconds > self.freshness_limit_seconds
        data["freshness_limit_seconds"] = int(self.freshness_limit_seconds)
        data["freshness_status"] = "stale" if is_stale else "fresh"
        if is_stale and self.reject_stale:
            raise ValueError("D_SAVED_RUN_STALE")
        summary_text = _summarize_descriptive_data(
            run_id=context.run_id,
            capability=capability,
            data=data,
            provenance_modes=provenance_modes,
        )
        if is_stale:
            summary_text = (
                f"{summary_text} Freshness: stale saved run "
                f"(age={int(data_age_seconds)}s > limit={int(self.freshness_limit_seconds)}s)."
            )
        return [
            EvidenceEnvelope(
                evidence_id=new_evidence_id(),
                correlation_id=correlation_id,
                source=self.source,
                capability=capability,
                source_ref=f"run:{context.run_id}",
                source_record_id=context.run_id,
                context=context,
                freshness_class=FreshnessClass.CACHED,
                observed_at=observed,
                data_age_seconds=data_age_seconds,
                eligibility=EligibilityState.ELIGIBLE,
                summary=summary_text,
                structured_data=data,
                citations=[Citation(label="Selected workflow descriptive run", source_ref=f"run:{context.run_id}")],
                selected=True,
                invoked=True,
                returned=True,
            )
        ]
