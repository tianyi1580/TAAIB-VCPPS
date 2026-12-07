"""Coherent synthetic Source-5 server; never a client payload or live acceptance."""
from copy import deepcopy
from datetime import datetime, timedelta, timezone
import json
from urllib.parse import unquote

import httpx

from taaib_workbench.integration.erp_client import ERPClient, REQUIRED_CAPABILITIES, ROUTES
from taaib_workbench.integration.erp_contract import Binding


def binding(**patch):
    return Binding.model_validate(dict(tenant_id="tenant-a", vcpps_id="line-a", deployment_code="SYNTHETIC-ERP",
        api_key="synthetic-token", business_keys={"sku": "SKU-SYNTH", "assetKey": "ASSET-SYNTH",
            "productionRunKey": "RUN-SYNTH", "scenarioId": "SCENARIO-SYNTH", "documentKey": "DOC-SYNTH", "projectKey": "PROJECT-SYNTH"},
        callbacks_enabled=True) | patch)


class FakeERP:
    def __init__(self, selected=None):
        self.binding = selected or binding()
        self.requests = []
        self.errors = {}
        # Per-operation failures consumed one request at a time: a status code or an httpx error class.
        self.fail_sequence = {}
        self.patch = lambda operation, payload: payload
        self.response_resource = None
        self.postures = {code: "LIVE" for code in ROUTES}
        self.postures.update({"effective-policy": "INDEX", "enterprise-context": "INDEX", "knowledge-governance": "INDEX"})

    def envelope(self, code, correlation_id="synthetic-correlation", keys=None):
        now = (datetime.now(timezone.utc) - timedelta(seconds=1)).isoformat()
        uri = "erp://" + self.binding.deployment_code + "/" + ERPClient(self.binding).resource_path(
            code, keys or self.binding.business_keys).split("/", 3)[-1]
        row = {"resourceUri": unquote(uri), "businessKey": "SYNTHETIC-RECORD", "recordVersion": "synthetic-v1",
               "sourceModule": ROUTES[code]["module"], "retrievedAt": now, "SyntheticValue": 17}
        row.update({field: "synthetic" for field in ROUTES[code]["fields"]})
        if code == "effective-policy":
            row.update(effectivePolicyHash="synthetic-policy", policyVersion="1.1")
        if code == "knowledge-governance":
            row.update(AIIndexingAllowed=True, LifecycleStatus="Published", ApprovalStatus="Approved",
                ProcessingStatus="Ready", ContentBodyIncluded=False, ExtractedTextIncluded=False)
        return {"status": True, "contractVersion": "1.1", "erpRelease": "8.5.2",
            "deploymentCode": self.binding.deployment_code, "resource": code,
            "asOf": now, "freshness": {"state": "Current", "mode": self.postures[code], "budgetSeconds": 300},
            "realityClass": "ACTUAL" if "ACTUAL" in ROUTES[code]["reality_support"] else "PROJECTED" if code != "scenario-commitment" else "PLANNED",
            "authoritativeSource": "Synthetic ERP authority", "data": [row],
            "provenance": {"retrievedAt": now, "correlationId": correlation_id, "sourceModule": ROUTES[code]["module"]}, "warnings": []}

    async def handle(self, request):
        self.requests.append(request)
        path = request.url.path
        operation = path.rsplit("/", 1)[-1]
        if self.fail_sequence.get(operation):
            failure = self.fail_sequence[operation].pop(0)
            if isinstance(failure, type):
                raise failure("synthetic transport failure", request=request)
            return httpx.Response(failure, json={"detail": "synthetic-upstream-private-error"})
        if operation in self.errors:
            return httpx.Response(self.errors[operation], json={"detail": "synthetic-upstream-private-error"},
                                  headers={"Location": "https://elsewhere.invalid/stolen"})
        meta = {"status": True, "contractVersion": "1.1", "erpRelease": "8.5.2", "deploymentCode": self.binding.deployment_code}
        if operation == "handshake":
            payload = {**meta, "serviceName": "Synthetic Source-5", "sourceType": "ERP_BUSINESS_OPERATING_REALITY",
                "serverTime": datetime.now(timezone.utc).isoformat(), "capabilities": sorted(REQUIRED_CAPABILITIES)}
        elif operation == "modules":
            modules = {}
            for code, spec in ROUTES.items():
                modules.setdefault(spec["module"], []).append({"code": code, "posture": self.postures[code], "freshnessBudgetSeconds": 300})
            payload = {**meta, "effectivePolicy": {"hash": "synthetic-policy", "version": "1.1"},
                "moduleCatalogVersion": "1.0", "items": [{"code": code, "resources": resources} for code, resources in modules.items()]}
        elif operation == "resources":
            payload = {**meta, "effectivePolicyHash": "synthetic-policy", "items": [
                {"code": code, "posture": self.postures[code], "freshnessBudgetSeconds": 300} for code in ROUTES]}
        elif operation == "effective-policy":
            payload = self.envelope("effective-policy", request.headers["x-correlation-id"])
        elif operation == "context" and request.method == "POST":
            body = json.loads(request.content)
            payload = self.envelope('effective-policy', request.headers['x-correlation-id'])
            payload.update(resource='composite-context', data=[{'resource': code, 'evidence': self.envelope(code,
                request.headers['x-correlation-id'], body['questionContext'])} for code in body['resources']])
            payload['freshness']['mode'] = 'LIVE' if any(self.postures[code] == 'LIVE' for code in body['resources']) else 'INDEX'
            payload['provenance'].update(aggregationOnly=True, llmGeneration=False)
        elif operation in {"rag-audit", "usage"}:
            payload = self.envelope('effective-policy', request.headers['x-correlation-id'])
            payload.update(resource=operation, data=[])
        elif operation == "changes":
            since = int(request.url.params.get("since", 0))
            payload = {**meta, "cursor": since + 1, "items": [{"cursor": since + 1,
                "resourceCode": "knowledge-governance", "resourceKey": "DOC-SYNTH", "changeType": "UPSERT",
                "realityClass": "ACTUAL", "changedAt": (datetime.now(timezone.utc) - timedelta(seconds=1)).isoformat()}]}
        else:
            matches = [code for code in ROUTES if path.endswith(ERPClient(self.binding).resource_path(code, self.binding.business_keys))]
            code = self.response_resource or (matches[0] if matches else "product-demand")
            payload = self.envelope(code, request.headers["x-correlation-id"])
        return httpx.Response(200, json=self.patch(operation, deepcopy(payload)))
