from __future__ import annotations

import json
import logging
import os
from typing import Sequence
from urllib.error import HTTPError, URLError
from urllib.request import Request, urlopen

from taaib_workbench.domain.enums import EligibilityState, FreshnessClass, PolicyResultState, SourceCode, SourceLifecycleState
from taaib_workbench.domain.models import (
    QueryRequest,
    SourceAvailability,
    SourceDecision,
    SourcePlan,
)

from .utils import normalize_source_code

logger = logging.getLogger(__name__)

WS_D_BASE_URL = (os.getenv("WS_D_BASE_URL") or "http://ws-d-rag:9000").strip().rstrip("/")


class WsDDirectorAdapter:
    """Production DirectorPort implementation for Five-Source Adapter Workbench.

    Delegates source planning to the existing Director on ws-d via POST /rag/plan.
    """

    def __init__(self, ws_d_url: str | None = None, timeout: float = 6.0) -> None:
        self.ws_d_url = (ws_d_url or WS_D_BASE_URL).rstrip("/")
        self.timeout = timeout

    async def plan(
        self, request: QueryRequest, availability: Sequence[SourceAvailability]
    ) -> SourcePlan:
        url = f"{self.ws_d_url}/rag/plan"
        body = json.dumps({
            "query": request.question,
            # mode="json": the workflow time window holds datetimes, which json.dumps cannot encode.
            "user_context": request.context.model_dump(mode="json"),
        }).encode("utf-8")

        req = Request(
            url=url,
            data=body,
            headers={"Content-Type": "application/json", "Accept": "application/json"},
            method="POST",
        )

        try:
            with urlopen(req, timeout=self.timeout) as resp:
                data = json.loads(resp.read().decode("utf-8"))
                decisions = []
                for d in data.get("decisions", []):
                    src_code = normalize_source_code(d.get("source", ""))
                    if not src_code:
                        continue
                    decisions.append(SourceDecision(
                        source=src_code,
                        eligible=EligibilityState(d.get("eligible", "eligible")),
                        selected=d.get("selected", False),
                        reason_code=d.get("reason_code", "UNKNOWN"),
                        rationale=d.get("rationale", ""),
                        policy_result=PolicyResultState(d.get("policy_result", "not_evaluated")),
                        freshness_requirement=FreshnessClass(d.get("freshness_requirement", "unknown")),
                        capability=d.get("capability"),
                        parameters=d.get("parameters", {}),
                        required=d.get("required", False),
                        state=SourceLifecycleState(d.get("state", "ready")),
                    ))

                return SourcePlan(
                    intent_class=data.get("intent_class", "general"),
                    confidence=data.get("confidence", 1.0),
                    required_evidence=data.get("required_evidence", []),
                    decisions=decisions,
                    plan_version=data.get("plan_version", "ws-d-v1"),
                )

        except (HTTPError, URLError, TimeoutError, Exception) as exc:
            logger.warning(f"ws-d plan endpoint error: {exc}. Using deterministic local fallback plan.")
            return self._local_plan(request, availability)

    def _local_plan(self, request: QueryRequest, availability: Sequence[SourceAvailability]) -> SourcePlan:
        q = request.question.lower()
        selected = {SourceCode.AAS}
        intent_class = "context_only"

        if any(x in q for x in ("approve", "sign off", "commit", "release")):
            intent_class = "high_stakes_signoff"
            selected.update([SourceCode.TELEMETRY, SourceCode.DESCRIPTIVE_AI, SourceCode.RAG_DOCUMENTS, SourceCode.ERP])
        elif any(x in q for x in ("manual", "procedure", "sop", "spec", "drawing", "document", "what does")):
            intent_class = "manual_lookup"
            selected.add(SourceCode.RAG_DOCUMENTS)
        elif any(x in q for x in ("now", "sensor", "alarm", "temperature", "speed", "pressure", "vibration", "running")):
            intent_class = "current_state"
            selected.add(SourceCode.TELEMETRY)
        elif any(x in q for x in ("why", "root cause", "optimiz", "bottleneck", "anomaly", "deviation")):
            intent_class = "root_cause"
            selected.add(SourceCode.TELEMETRY)
            selected.add(SourceCode.DESCRIPTIVE_AI)
        elif any(x in q for x in ("order", "inventory", "customer", "cost", "margin", "finance", "schedule")):
            intent_class = "business_consequence"
            selected.add(SourceCode.ERP)

        decisions = []
        for src in [SourceCode.AAS, SourceCode.TELEMETRY, SourceCode.DESCRIPTIVE_AI, SourceCode.RAG_DOCUMENTS, SourceCode.ERP]:
            use = src in selected
            decisions.append(SourceDecision(
                source=src,
                eligible=EligibilityState.ELIGIBLE,
                selected=use,
                reason_code=f"{src.value}_REQUIRED" if use else f"NO_{src.value}_INTENT",
                rationale=f"Deterministic plan fallback for {src.value}",
                policy_result=PolicyResultState.NOT_EVALUATED,
                freshness_requirement=FreshnessClass.UNKNOWN,
                capability=("search" if src == SourceCode.RAG_DOCUMENTS else "describe_context"
                            if src == SourceCode.AAS else "get_current_state" if src == SourceCode.TELEMETRY else None),
                parameters={"question": request.question} if use else {},
                required=use and src == SourceCode.AAS,
                state=SourceLifecycleState.READY if use else SourceLifecycleState.SKIPPED,
            ))

        return SourcePlan(
            intent_class=intent_class,
            confidence=1.0,
            decisions=decisions,
            plan_version="local-fallback-v1",
        )
