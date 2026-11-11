"""Public document register and file routes on the /rag boundary.

Identity and vCPPS access are checked here, with the same session and membership checks the
Workbench uses; the tenant always comes from the verified session, never from the browser.
The records and the file itself are read from ws-d on the internal network.
"""
from __future__ import annotations

import re
import uuid
from typing import Any, Optional

import httpx
from fastapi import FastAPI, HTTPException, Query, Request
from fastapi.responses import Response

from taaib_workbench.domain.models import ContextSpine
from taaib_workbench.integration.ws_a_security import HostAccessError, SessionActor

MAX_FILE_BYTES = 100 * 1024 * 1024
_DOC_ID = re.compile(r"^[A-Za-z0-9][A-Za-z0-9._:-]{0,199}$")
_MESSAGES = {
    "IDENTITY_UNAUTHORIZED": "A valid platform session is required.",
    "CONTEXT_UNAUTHORIZED": "Access to the selected context is denied.",
    "CONTEXT_CHECK_UNAVAILABLE": "Cannot verify context access right now.",
    "CONTEXT_UNRESOLVED": "A selected vCPPS is required.",
    "DOCUMENT_NOT_FOUND": "Document not found for the selected vCPPS.",
    "DOCUMENT_NOT_VIEWABLE": "This document is not indexed and approved.",
    "DOCUMENT_FILE_UNAVAILABLE": "The original file is not available.",
    "DOCUMENTS_UNAVAILABLE": "The document service is not available right now.",
}
_PASS_THROUGH = {400: {"CONTEXT_UNRESOLVED"}, 404: {"DOCUMENT_NOT_FOUND", "DOCUMENT_FILE_UNAVAILABLE"},
                 409: {"DOCUMENT_NOT_VIEWABLE"}}


def _error(status_code: int, code: str) -> HTTPException:
    return HTTPException(status_code=status_code, detail={
        "code": code, "message": _MESSAGES[code], "correlation_id": str(uuid.uuid4()),
    })


def _upstream_error(response: httpx.Response) -> HTTPException:
    """Map a ws-d failure to a safe public error; never forward upstream text."""
    code = None
    try:
        detail = response.json().get("detail")
        code = detail.get("code") if isinstance(detail, dict) else None
    except (ValueError, AttributeError):
        pass
    if code in _PASS_THROUGH.get(response.status_code, ()):
        return _error(response.status_code, code)
    return _error(503, "DOCUMENTS_UNAVAILABLE")


def mount_documents(app: FastAPI, services: Any, ws_d_base_url: str, timeout: float = 8.0,
                    client: Optional[httpx.AsyncClient] = None) -> None:
    async def authorized_context(request: Request, vcpps_id: str) -> dict[str, str]:
        identity, authorizer = services.identity, services.context_authorizer
        if identity is None or authorizer is None:
            raise _error(503, "CONTEXT_CHECK_UNAVAILABLE")
        try:
            actor = await identity.actor_from_headers(dict(request.headers))
            if not isinstance(actor, SessionActor):
                raise HostAccessError(403, "CONTEXT_UNAUTHORIZED")
            context = ContextSpine(tenant_id=actor.tenant_id, vcpps_id=vcpps_id.strip())
            await authorizer.assert_context_access(actor, context, "documents")
        except HostAccessError as exc:
            raise _error(exc.status_code, exc.code) from exc
        return {"tenant_id": context.tenant_id, "vcpps_id": context.vcpps_id}

    async def ws_d(path: str, payload: dict[str, Any]) -> httpx.Response:
        try:
            if client is not None:
                response = await client.post(ws_d_base_url + path, json=payload, timeout=timeout)
            else:
                async with httpx.AsyncClient(follow_redirects=False) as own:
                    response = await own.post(ws_d_base_url + path, json=payload, timeout=timeout)
        except httpx.HTTPError as exc:
            raise _error(503, "DOCUMENTS_UNAVAILABLE") from exc
        if response.status_code != 200:
            raise _upstream_error(response)
        return response

    @app.get("/rag/documents")
    async def list_documents(request: Request, vcpps_id: str = Query(min_length=1, max_length=200)):
        context = await authorized_context(request, vcpps_id)
        response = await ws_d("/rag/documents", {"context": context})
        try:
            documents = response.json()["documents"]
            if not isinstance(documents, list):
                raise ValueError()
        except (ValueError, KeyError, TypeError) as exc:
            raise _error(503, "DOCUMENTS_UNAVAILABLE") from exc
        return {"vcpps_id": context["vcpps_id"], "documents": documents}

    @app.get("/rag/documents/{doc_id}/file")
    async def document_file(doc_id: str, request: Request,
                            vcpps_id: str = Query(min_length=1, max_length=200)):
        if not _DOC_ID.match(doc_id):
            raise _error(404, "DOCUMENT_NOT_FOUND")
        context = await authorized_context(request, vcpps_id)
        response = await ws_d("/rag/documents/file", {"context": context, "doc_id": doc_id})
        content = response.content
        if (response.headers.get("content-type", "").split(";")[0].strip() != "application/pdf"
                or not content.startswith(b"%PDF-") or len(content) > MAX_FILE_BYTES):
            raise _error(404, "DOCUMENT_FILE_UNAVAILABLE")
        return Response(content=content, media_type="application/pdf", headers={
            "Content-Disposition": f'inline; filename="{doc_id}.pdf"',
            "X-Content-Type-Options": "nosniff",
            "Cache-Control": "private, no-store",
        })
