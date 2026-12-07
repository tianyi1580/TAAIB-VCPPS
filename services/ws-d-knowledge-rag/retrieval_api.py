"""Private DOC-03 endpoints. Host authentication/authorization stays in ws-b."""
import uuid

from fastapi import APIRouter, Body, HTTPException

try:
    from .helpers import RetrievalError
    from .repository import QdrantMongoRepository, RepositoryUnavailable, ScopeError, scoped_filter
except ImportError:
    from helpers import RetrievalError
    from repository import QdrantMongoRepository, RepositoryUnavailable, ScopeError, scoped_filter


def retrieval_http_error(exc):
    return HTTPException(status_code=exc.status_code, detail={
        "code": exc.code, "message": str(exc), "correlation_id": str(uuid.uuid4()),
    })


def search_arguments(body):
    """Accept the direct contract and the workbench adapter's {context, parameters} envelope."""
    parameters = body.get("parameters") if isinstance(body.get("parameters"), dict) else {}
    return {
        "query": body.get("query") or parameters.get("query") or parameters.get("question"),
        "filters": body.get("filters", parameters.get("filters")),
        "top_k": body.get("top_k", parameters.get("top_k")),
    }


def build_router(get_repository):
    router = APIRouter()

    def repository():
        repo = get_repository()
        if not isinstance(repo, QdrantMongoRepository):
            raise RepositoryUnavailable("Document retrieval is not configured")
        return repo

    @router.post("/rag/search")
    def search(body: dict = Body(...)):
        try:
            # Validate scope before resolving the backend; no dependency calls without scope.
            from_scope = body.get("context")
            arguments = search_arguments(body)
            scoped_filter(from_scope, arguments["filters"])
            return repository().search(arguments["query"], from_scope, arguments["filters"], arguments["top_k"])
        except RetrievalError as exc:
            raise retrieval_http_error(exc) from exc

    @router.post("/rag/cards")
    def cards(body: dict = Body(...)):
        try:
            scoped_filter(body.get("context"))
            if "chunk_ids" not in body:
                raise ScopeError("chunk_ids is required")
            return {"cards": repository().get_cards(body["chunk_ids"], body.get("context"))}
        except RetrievalError as exc:
            raise retrieval_http_error(exc) from exc

    return router
