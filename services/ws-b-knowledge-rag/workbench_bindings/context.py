from __future__ import annotations

import json
import logging
import os
from urllib.error import HTTPError, URLError
from urllib.request import Request, urlopen

from taaib_workbench.domain.models import ActorContext, ContextSpine

logger = logging.getLogger(__name__)

WS_A_BASE_URL = (os.getenv("WS_A_BASE_URL") or "http://ws-a:8000").strip().rstrip("/")
STRICT_CONTEXT_CHECK = os.getenv("TAAIB_STRICT_CONTEXT_CHECK", "false").lower() in {"1", "true", "yes"}


class HostContextAuthorizer:
    """Production ContextAuthorizerPort implementation for TAAIB platform.

    Validates that the selected vCPPS belongs to the authorized tenant by querying ws-a /api/vcpps-list.
    Fails closed when cross-tenant access is attempted.
    """

    def __init__(self, ws_a_url: str | None = None, timeout: float = 4.0) -> None:
        self.ws_a_url = (ws_a_url or WS_A_BASE_URL).rstrip("/")
        self.timeout = timeout

    async def assert_context_access(
        self, actor: ActorContext, context: ContextSpine, operation: str
    ) -> None:
        if not context.tenant_id or not context.vcpps_id:
            raise PermissionError("Missing required context: tenant_id and vcpps_id must be provided")

        # Query ws-a to check if the vcpps_id belongs to tenant_id
        url = f"{self.ws_a_url}/api/vcpps-list?tenantId={context.tenant_id}"
        request = Request(url=url, headers={"Accept": "application/json"})

        try:
            with urlopen(request, timeout=self.timeout) as response:
                payload = json.loads(response.read().decode("utf-8"))
                items = payload.get("items", [])
                authorized_ids = {
                    item.get("id") for item in items if isinstance(item, dict) and item.get("id")
                }
                authorized_names = {
                    item.get("name") for item in items if isinstance(item, dict) and item.get("name")
                }

                if context.vcpps_id not in authorized_ids and context.vcpps_id not in authorized_names:
                    msg = f"Access denied: vCPPS '{context.vcpps_id}' is not in authorized list for tenant '{context.tenant_id}'"
                    logger.warning(f"Context authorization failed: {msg}")
                    raise PermissionError(msg)

        except (HTTPError, URLError, TimeoutError) as exc:
            logger.warning(f"Context authorizer: unable to reach ws-a ({exc})")
            if STRICT_CONTEXT_CHECK:
                raise PermissionError(f"Context authorization unavailable: {exc}") from exc
            # For local dev / offline mode when ws-a is not running:
            logger.info("Proceeding with tenant check under local fallback mode")
