"""Example only: inject short-lived source credentials without static secrets.

The factory deliberately rejects Authorization/Cookie/API-key values in
TAAIB_SOURCE_STATIC_HEADERS_JSON. If a deployed source requires a token, wrap the normal
transport with DynamicHeaderTransport and obtain the credential through the platform's
existing secret/token provider.
"""
from __future__ import annotations

from taaib_workbench.adapters.transport import DynamicHeaderTransport, HttpJsonTransport, TransportRequest


class ExistingCredentialProvider:
    async def token_for_source(self, operation: str) -> str:
        # Call the already-approved host credential mechanism here.
        raise NotImplementedError


def build_transport(provider: ExistingCredentialProvider) -> DynamicHeaderTransport:
    base = HttpJsonTransport(verify_tls=True)

    async def headers_for(request: TransportRequest) -> dict[str, str]:
        token = await provider.token_for_source(request.operation)
        return {"Authorization": f"Bearer {token}"}

    return DynamicHeaderTransport(base, headers_for)


# Pass the returned transport to build_configured_adapters(..., transport=transport).
# The token never enters source capability configuration, UI payloads or audit evidence.
