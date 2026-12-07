from __future__ import annotations

import asyncio
import inspect
from abc import ABC, abstractmethod
from dataclasses import dataclass, field
from typing import Any, Awaitable, Callable, Dict, Optional

import httpx


@dataclass(frozen=True)
class TransportRequest:
    method: str
    operation: str
    path: str = ""
    base_url: str = ""
    headers: Dict[str, str] = field(default_factory=dict)
    query: Dict[str, Any] = field(default_factory=dict)
    body: Dict[str, Any] = field(default_factory=dict)
    timeout_seconds: float = 15.0


@dataclass
class TransportResponse:
    ok: bool
    status_code: int
    data: Any = None
    headers: Dict[str, str] = field(default_factory=dict)
    safe_error: Optional[str] = None


class AdapterTransport(ABC):
    @abstractmethod
    async def execute(self, request: TransportRequest) -> TransportResponse:
        raise NotImplementedError


class HttpJsonTransport(AdapterTransport):
    """HTTP JSON transport suitable for local/container/internal APIs.

    It deliberately does not own auth. Existing deployment auth can inject headers
    through a factory or reverse proxy. Static headers are allowed for non-secret
    integration metadata only.
    """

    def __init__(self, *, verify_tls: bool = True) -> None:
        self.verify_tls = verify_tls

    async def execute(self, request: TransportRequest) -> TransportResponse:
        url = request.path
        if request.base_url:
            url = request.base_url.rstrip("/") + "/" + request.path.lstrip("/")
        try:
            async with httpx.AsyncClient(verify=self.verify_tls, timeout=request.timeout_seconds) as client:
                response = await client.request(
                    request.method.upper(),
                    url,
                    headers=request.headers,
                    params=request.query,
                    json=request.body if request.method.upper() not in {"GET", "HEAD"} else None,
                )
            data: Any
            try:
                data = response.json()
            except Exception:
                data = {"text": response.text[:4000]}
            return TransportResponse(
                ok=response.is_success,
                status_code=response.status_code,
                data=data,
                headers={k: v for k, v in response.headers.items() if k.lower() in {"etag", "last-modified", "content-type"}},
                safe_error=None if response.is_success else f"Upstream returned HTTP {response.status_code}",
            )
        except httpx.TimeoutException:
            return TransportResponse(ok=False, status_code=504, safe_error="Upstream source timed out")
        except httpx.HTTPError as exc:
            return TransportResponse(ok=False, status_code=502, safe_error=f"Upstream source communication failed: {type(exc).__name__}")


class CallableTransport(AdapterTransport):
    """Adapter transport for already-deployed Python helpers/functions.

    The callable receives keyword arguments: operation, query, body, headers.
    This keeps the seed compatible with helpers that already exist in the current
    Intelligence Layer without forcing HTTP around them.
    """

    def __init__(self, operations: Dict[str, Callable[..., Any]]) -> None:
        self.operations = operations

    async def execute(self, request: TransportRequest) -> TransportResponse:
        fn = self.operations.get(request.operation)
        if fn is None:
            return TransportResponse(ok=False, status_code=501, safe_error=f"No callable bound for {request.operation}")
        try:
            result = fn(operation=request.operation, query=request.query, body=request.body, headers=request.headers)
            if inspect.isawaitable(result):
                result = await result
            elif inspect.isgenerator(result):
                result = list(result)
            return TransportResponse(ok=True, status_code=200, data=result)
        except Exception as exc:  # safe boundary; details stay in server logs in real integration
            return TransportResponse(ok=False, status_code=500, safe_error=f"Bound helper failed: {type(exc).__name__}")


class CompositeTransport(AdapterTransport):
    """Resolve operation-specific transports, useful during incremental migration."""

    def __init__(self, default: AdapterTransport, overrides: Optional[Dict[str, AdapterTransport]] = None) -> None:
        self.default = default
        self.overrides = overrides or {}

    async def execute(self, request: TransportRequest) -> TransportResponse:
        return await self.overrides.get(request.operation, self.default).execute(request)


class DynamicHeaderTransport(AdapterTransport):
    """Inject request-scoped headers without storing credentials in adapter config.

    Bind this wrapper to the host platform's existing token/credential provider. The
    provider may be sync or async and receives the full ``TransportRequest`` so it can
    derive a source-specific short-lived credential. Returned headers override non-secret
    static headers for the outgoing call but are never added to evidence/audit objects.
    """

    def __init__(
        self,
        inner: AdapterTransport,
        header_provider: Callable[[TransportRequest], Dict[str, str] | Awaitable[Dict[str, str]]],
    ) -> None:
        self.inner = inner
        self.header_provider = header_provider

    async def execute(self, request: TransportRequest) -> TransportResponse:
        supplied = self.header_provider(request)
        if inspect.isawaitable(supplied):
            supplied = await supplied
        merged = dict(request.headers)
        merged.update(dict(supplied or {}))
        wrapped = TransportRequest(
            method=request.method,
            operation=request.operation,
            path=request.path,
            base_url=request.base_url,
            headers=merged,
            query=request.query,
            body=request.body,
            timeout_seconds=request.timeout_seconds,
        )
        return await self.inner.execute(wrapped)
