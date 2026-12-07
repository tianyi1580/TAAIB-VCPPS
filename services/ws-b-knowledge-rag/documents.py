"""Public document register and file routes on the /rag boundary.

Identity and vCPPS access are checked here, with the same session and membership checks the
Workbench uses; the tenant always comes from the verified session, never from the browser.
The records and the file itself are read from ws-d on the internal network.

A Tenant Admin can approve a document for AI use, or withdraw the approval, from here. The
platform keeps the approval record: ws-a writes it to the vCPPS document API as the session
user (it resolves the session and the Admin role itself), then ws-d mirrors the recorded answer
onto the register, the cards and the index.
"""
from __future__ import annotations

import logging
import os
import re
import uuid
from typing import Any, Optional

import httpx
from fastapi import Body, FastAPI, HTTPException, Query, Request
from fastapi.responses import Response

from taaib_workbench.domain.models import ContextSpine
from taaib_workbench.integration.ws_a_security import HostAccessError, SessionActor

logger = logging.getLogger(__name__)
MAX_FILE_BYTES = 100 * 1024 * 1024
_FORWARDED_IDENTITY = ("authorization", "x-forwarded-email", "x-forwarded-preferred-username")
APPROVAL_PATH = "/internal/workbench/documents/ai-approval"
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
    "INVALID_REQUEST": "approvedForAi must be true or false.",
    "DOCUMENT_NOT_PLATFORM": "This document's approval is not recorded in the vCPPS platform.",
    "APPROVAL_FORBIDDEN": "Only a Tenant Admin can approve documents for AI use.",
    "APPROVAL_NOT_RECORDED": "The platform did not record the approval; nothing was changed.",
    "APPROVAL_UNAVAILABLE": "The approval service is not available right now; nothing was changed.",
}
_PASS_THROUGH = {400: {"CONTEXT_UNRESOLVED"}, 404: {"DOCUMENT_NOT_FOUND", "DOCUMENT_FILE_UNAVAILABLE"},
                 409: {"DOCUMENT_NOT_VIEWABLE", "DOCUMENT_NOT_PLATFORM"}}
# ws-a approval write-back status → public error. Anything else means nothing was recorded.
_APPROVAL_ERRORS = {401: (401, "IDENTITY_UNAUTHORIZED"), 403: (403, "APPROVAL_FORBIDDEN"),
                    404: (404, "DOCUMENT_NOT_FOUND"), 502: (502, "APPROVAL_NOT_RECORDED")}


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
                    client: Optional[httpx.AsyncClient] = None, ws_a_base_url: Optional[str] = None,
                    ws_a_client: Optional[httpx.AsyncClient] = None) -> None:
    ws_a_url = (ws_a_base_url or getattr(services.identity, "base_url", None)
                or os.getenv("WS_A_BASE_URL", "http://ws-a:8000")).rstrip("/")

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

    async def write_to_platform(request: Request, payload: dict[str, Any]) -> dict[str, Any]:
        headers = {k: v for k, v in request.headers.items() if k.lower() in _FORWARDED_IDENTITY and v.strip()}
        if not headers:
            raise _error(401, "IDENTITY_UNAUTHORIZED")
        try:
            if ws_a_client is not None:
                response = await ws_a_client.post(ws_a_url + APPROVAL_PATH, json=payload, headers=headers,
                                                  timeout=timeout)
            else:
                async with httpx.AsyncClient(follow_redirects=False, trust_env=False) as own:
                    response = await own.post(ws_a_url + APPROVAL_PATH, json=payload, headers=headers,
                                              timeout=timeout)
        except httpx.HTTPError as exc:
            raise _error(503, "APPROVAL_UNAVAILABLE") from exc
        if response.status_code != 200:
            status, code = _APPROVAL_ERRORS.get(response.status_code, (503, "APPROVAL_UNAVAILABLE"))
            if response.status_code == 403:
                try:
                    detail = response.json().get("detail")
                    if isinstance(detail, dict) and detail.get("code") == "CONTEXT_UNAUTHORIZED":
                        code = "CONTEXT_UNAUTHORIZED"
                except (ValueError, AttributeError):
                    pass
            raise _error(status, code)
        try:
            recorded = response.json()
            if type(recorded.get("approvedForAi")) is not bool:
                raise ValueError()
        except (ValueError, AttributeError) as exc:
            raise _error(502, "APPROVAL_NOT_RECORDED") from exc
        return recorded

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

    @app.post("/rag/documents/{doc_id}/ai-approval")
    async def document_ai_approval(doc_id: str, request: Request,
                                   vcpps_id: str = Query(min_length=1, max_length=200),
                                   body: Any = Body(default=None)):
        if not _DOC_ID.match(doc_id):
            raise _error(404, "DOCUMENT_NOT_FOUND")
        approved = body.get("approvedForAi") if isinstance(body, dict) else None
        if type(approved) is not bool:
            raise _error(400, "INVALID_REQUEST")
        context = await authorized_context(request, vcpps_id)
        try:
            slot = (await ws_d("/rag/documents/slot", {"context": context, "doc_id": doc_id})).json()
            source_system, kind, id_short = slot["source_system"], slot["submodel_kind"], slot["id_short"]
        except (ValueError, KeyError, TypeError) as exc:
            raise _error(503, "DOCUMENTS_UNAVAILABLE") from exc
        if source_system != "vcpps" or not kind or not id_short:
            raise _error(409, "DOCUMENT_NOT_PLATFORM")
        recorded = await write_to_platform(request, {
            "vcppsId": context["vcpps_id"], "submodelKind": kind, "idShort": id_short,
            "skuId": slot.get("sku_id") if kind == "bom" else None, "approvedForAi": approved,
        })
        correlation_id = str(uuid.uuid4())
        # Audit line: the platform holds the record; this ties it to the Workbench request.
        logger.info("document_ai_approval correlation=%s doc=%s vcpps=%s approved=%s approver=%s",
                    correlation_id, doc_id, context["vcpps_id"], recorded["approvedForAi"],
                    recorded.get("approverUserId") or "-")
        # search_updated: the register and cards follow the platform, which is what search re-checks.
        document, index_updated = None, False
        try:
            mirrored = (await ws_d("/rag/documents/approval",
                                   {"context": context, "doc_id": doc_id, "approval": recorded})).json()
            document, index_updated = mirrored["document"], mirrored["index_updated"] is True
            if not isinstance(document, dict):
                raise ValueError()
        except (HTTPException, ValueError, KeyError, TypeError):
            document, index_updated = None, False
            logger.warning("document_ai_approval correlation=%s recorded in the platform, not mirrored; "
                           "the next sync applies it", correlation_id)
        return {"doc_id": doc_id, "vcpps_id": context["vcpps_id"], "correlation_id": correlation_id,
                "approval": {k: recorded.get(k) for k in ("approvedForAi", "approverRole", "approverUserId",
                                                         "approverName", "approvedAt")},
                "document": document, "search_updated": document is not None, "index_updated": index_updated}
