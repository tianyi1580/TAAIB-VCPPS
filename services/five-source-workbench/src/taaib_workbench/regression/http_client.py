from __future__ import annotations

from typing import Optional

import httpx

from taaib_workbench.domain.models import QueryExecutionResponse, QueryPlanResponse, QueryRequest


class WorkbenchHttpClient:
    """Small remote acceptance client for an already-mounted workbench API."""

    def __init__(
        self,
        base_url: str,
        *,
        api_prefix: str = "/api/intelligence",
        timeout_seconds: float = 30.0,
        bearer_token: Optional[str] = None,
        verify_tls: bool = True,
    ) -> None:
        self.base_url = base_url.rstrip("/")
        self.api_prefix = "/" + api_prefix.strip("/")
        self.timeout_seconds = timeout_seconds
        self.bearer_token = bearer_token
        self.verify_tls = verify_tls

    def _headers(self) -> dict[str, str]:
        headers = {"Accept": "application/json", "Content-Type": "application/json"}
        if self.bearer_token:
            headers["Authorization"] = f"Bearer {self.bearer_token}"
        return headers

    async def plan(self, request: QueryRequest) -> QueryPlanResponse:
        async with httpx.AsyncClient(timeout=self.timeout_seconds, verify=self.verify_tls) as client:
            response = await client.post(
                f"{self.base_url}{self.api_prefix}/query/plan",
                headers=self._headers(),
                json=request.model_dump(mode="json", exclude_none=True),
            )
            response.raise_for_status()
            return QueryPlanResponse.model_validate(response.json())

    async def execute(self, request: QueryRequest) -> QueryExecutionResponse:
        async with httpx.AsyncClient(timeout=self.timeout_seconds, verify=self.verify_tls) as client:
            response = await client.post(
                f"{self.base_url}{self.api_prefix}/query/execute",
                headers=self._headers(),
                json=request.model_dump(mode="json", exclude_none=True),
            )
            response.raise_for_status()
            return QueryExecutionResponse.model_validate(response.json())
