from __future__ import annotations

import io
import json
from unittest.mock import patch
from urllib.error import URLError

import pytest

from taaib_workbench.domain.models import ActorContext, ContextSpine
import sys
from pathlib import Path

# Add ws-b knowledge rag to sys.path
ws_b_path = Path(__file__).resolve().parent.parent.parent / "ws-b-knowledge-rag"
if str(ws_b_path) not in sys.path:
    sys.path.insert(0, str(ws_b_path))

from workbench_bindings.context import HostContextAuthorizer


@pytest.mark.asyncio
async def test_missing_tenant_or_vcpps_raises_permission_error():
    from unittest.mock import Mock
    authorizer = HostContextAuthorizer()
    actor = ActorContext(actor_id="user-1", roles=("operator",))

    mock_context = Mock()
    mock_context.tenant_id = "tenant-a"
    mock_context.vcpps_id = ""
    with pytest.raises(PermissionError, match="Missing required context"):
        await authorizer.assert_context_access(actor, mock_context, "execute")

    mock_context.tenant_id = ""
    mock_context.vcpps_id = "line-01"
    with pytest.raises(PermissionError, match="Missing required context"):
        await authorizer.assert_context_access(actor, mock_context, "execute")


@pytest.mark.asyncio
async def test_authorized_vcpps_succeeds():
    authorizer = HostContextAuthorizer(ws_a_url="http://mock-ws-a:8000")
    actor = ActorContext(actor_id="user-1", roles=("operator",))
    context = ContextSpine(tenant_id="tenant-a", vcpps_id="line-01")

    mock_response = io.BytesIO(
        json.dumps({
            "items": [
                {"id": "line-01", "name": "Line 01", "tenant_id": "tenant-a"},
                {"id": "line-02", "name": "Line 02", "tenant_id": "tenant-a"},
            ]
        }).encode("utf-8")
    )

    with patch("workbench_bindings.context.urlopen") as mock_urlopen:
        mock_urlopen.return_value.__enter__.return_value = mock_response
        await authorizer.assert_context_access(actor, context, "execute")


@pytest.mark.asyncio
async def test_unauthorized_cross_tenant_vcpps_fails_closed():
    authorizer = HostContextAuthorizer(ws_a_url="http://mock-ws-a:8000")
    actor = ActorContext(actor_id="user-1", roles=("operator",))
    # Requesting line-03 which belongs to tenant-b, under tenant-a context
    context = ContextSpine(tenant_id="tenant-a", vcpps_id="line-03")

    mock_response = io.BytesIO(
        json.dumps({
            "items": [
                {"id": "line-01", "name": "Line 01", "tenant_id": "tenant-a"},
                {"id": "line-02", "name": "Line 02", "tenant_id": "tenant-a"},
            ]
        }).encode("utf-8")
    )

    with patch("workbench_bindings.context.urlopen") as mock_urlopen:
        mock_urlopen.return_value.__enter__.return_value = mock_response
        with pytest.raises(PermissionError, match="Access denied: vCPPS 'line-03' is not in authorized list"):
            await authorizer.assert_context_access(actor, context, "execute")


@pytest.mark.asyncio
async def test_ws_a_down_strict_fails_closed():
    authorizer = HostContextAuthorizer(ws_a_url="http://mock-ws-a:8000")
    actor = ActorContext(actor_id="user-1", roles=("operator",))
    context = ContextSpine(tenant_id="tenant-a", vcpps_id="line-01")

    with patch("workbench_bindings.context.urlopen", side_effect=URLError("Connection refused")):
        with patch("workbench_bindings.context.STRICT_CONTEXT_CHECK", True):
            with pytest.raises(PermissionError, match="Context authorization unavailable"):
                await authorizer.assert_context_access(actor, context, "execute")
