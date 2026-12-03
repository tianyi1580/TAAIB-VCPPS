"""
RAG API Service - FastAPI application for the RAG pipeline

Exposes the 7-module RAG pipeline as REST/WebSocket endpoints
"""

import logging
from typing import Dict, Any, Optional
from contextlib import asynccontextmanager

try:
    from fastapi import FastAPI, HTTPException, WebSocket
    from fastapi.responses import JSONResponse
    from pydantic import BaseModel
    FASTAPI_AVAILABLE = True
except ImportError:
    FASTAPI_AVAILABLE = False
    logger = logging.getLogger(__name__)
    logger.warning("FastAPI not installed, API endpoints will not be available")

try:
    from .rag_orchestrator import RAGOrchestrator
    from .config import RAGConfig
    from .helpers import RetrievalError
    from .retrieval_api import build_router, retrieval_http_error
    from .documents_api import build_documents_router
    from .repository import QdrantMongoRepository
except ImportError:
    # Support running as a top-level module (e.g. `uvicorn app:app`).
    from rag_orchestrator import RAGOrchestrator
    from config import RAGConfig
    from helpers import RetrievalError
    from retrieval_api import build_router, retrieval_http_error
    from documents_api import build_documents_router
    from repository import QdrantMongoRepository

logger = logging.getLogger(__name__)

# Initialize global orchestrator
orchestrator: Optional[RAGOrchestrator] = None


@asynccontextmanager
async def lifespan(app: FastAPI):
    """Manage FastAPI application lifecycle"""
    # Startup
    global orchestrator
    orchestrator = RAGOrchestrator()
    logger.info("RAG Pipeline initialized")
    yield
    # Shutdown
    close = getattr(orchestrator.helpers.repository, "close", None)
    if close:
        close()
    logger.info("RAG Pipeline shutdown")


if FASTAPI_AVAILABLE:
    app = FastAPI(
        title="TAAIB RAG Pipeline API",
        description="Retrieval-Augmented Generation pipeline with 7 modules",
        version="2.0.0",
        lifespan=lifespan,
    )

    app.include_router(build_router(lambda: orchestrator.helpers.repository if orchestrator else None))
    app.include_router(build_documents_router(lambda: orchestrator.helpers.repository if orchestrator else None))

    # ==================== Request / Response Models ====================

    class UserContext(BaseModel):
        """User context for RAG requests"""
        user_id: str
        tenant_id: str
        plant_id: str
        asset_ids: Optional[list] = []
        user_role: Optional[str] = "operator"

    class RAGRequest(BaseModel):
        """Request to process through RAG pipeline"""
        query: str
        user_context: UserContext

    class RAGProcessingResponse(BaseModel):
        """Response from RAG processing"""
        session_id: str
        rag_triggered: bool
        trigger: Optional[str] = None
        evidence_count: Optional[int] = None
        clarification_needed: Optional[bool] = False

    class GenAIResponse(BaseModel):
        """GenAI response to validate"""
        response_text: str
        session_id: str

    class ValidationResponse(BaseModel):
        """Enforcement validation response"""
        allowed: bool
        reason: Optional[str] = None
        cited_evidence: Optional[list] = []

    class SourcePlanRequest(BaseModel):
        query: str
        user_context: Optional[Dict[str, Any]] = None

    # ==================== REST Endpoints ====================

    @app.get("/health")
    async def health_check() -> Dict[str, str]:
        """Health check endpoint"""
        return {
            "status": "healthy",
            "service": "TAAIB RAG Pipeline",
            "version": "2.0.0",
        }

    @app.get("/ready")
    async def ready_check() -> Dict[str, Any]:
        """Readiness check used by Docker health checks and ws-b dependency probing."""
        if orchestrator is None:
            return JSONResponse(
                status_code=503,
                content={
                    "status": "not_ready",
                    "service": "TAAIB RAG Pipeline",
                    "reason": "orchestrator_not_initialized",
                },
            )
        if isinstance(orchestrator.helpers.repository, QdrantMongoRepository):
            dependencies = orchestrator.helpers.repository.readiness()
            ok = all(dependencies[k] == "ok" for k in ("qdrant", "embeddings", "mongo")) and dependencies["collection"] != "missing"
            return JSONResponse(status_code=200 if ok else 503, content={
                "status": "ready" if ok else "not_ready", "service": "TAAIB RAG Pipeline",
                "runtime": "initialized", **dependencies,
            })
        return {
            "status": "ready",
            "service": "TAAIB RAG Pipeline",
            "runtime": "initialized",
        }

    @app.post("/rag/process", response_model=RAGProcessingResponse)
    async def process_rag_request(request: RAGRequest) -> Dict[str, Any]:
        """
        Process a request through the RAG pipeline
        
        This endpoint:
        1. Runs Director to decide if RAG is needed
        2. Uses Helpers to retrieve knowledge
        3. Validates with Helpers_Utils
        4. Packages evidence with Booster
        5. Stores in Buckets
        6. Checks for clarifications with StoryGame
        
        Returns evidence for GenAI context
        """
        try:
            logger.info(f"Received RAG request: {request.query[:100]}")

            user_context_dict = request.user_context.model_dump()
            
            result = orchestrator.process_request(
                user_query=request.query,
                user_context=user_context_dict,
            )

            return {
                "session_id": result["session_id"],
                "rag_triggered": result.get("rag_triggered", False),
                "trigger": result.get("trigger"),
                "evidence_count": result.get("evidence", {}).get("count"),
                "clarification_needed": result.get("clarification_needed", False),
            }

        except RetrievalError as e:
            raise retrieval_http_error(e) from e
        except Exception as e:
            logger.error(f"Error processing RAG request: {str(e)}")
            raise HTTPException(status_code=500, detail=str(e))

    @app.post("/rag/retrieve")
    async def retrieve_evidence(request: RAGRequest) -> Dict[str, Any]:
        """
        Retrieve evidence for a user query
        
        Returns:
        - Retrieved evidence cards
        - Formatted evidence prompt
        - Session ID for tracking
        """
        try:
            user_context_dict = request.user_context.model_dump()
            
            result = orchestrator.process_request(
                user_query=request.query,
                user_context=user_context_dict,
            )

            evidence_cards = result.get("evidence", {}).get("cards", [])

            return {
                "session_id": result["session_id"],
                "evidence_cards": evidence_cards,
                "evidence_count": len(evidence_cards),
                "evidence_prompt": result.get("evidence", {}).get("prompt_format"),
            }

        except RetrievalError as e:
            raise retrieval_http_error(e) from e
        except Exception as e:
            logger.error(f"Error retrieving evidence: {str(e)}")
            raise HTTPException(status_code=500, detail=str(e))

    @app.post("/rag/plan")
    async def plan_sources(request: SourcePlanRequest) -> Dict[str, Any]:
        """
        Expose Director.plan_sources for the 5-source adapter workbench
        """
        try:
            if orchestrator is None or orchestrator.director is None:
                raise HTTPException(status_code=503, detail="RAG Director not initialized")
            return orchestrator.director.plan_sources(
                question=request.query,
                context=request.user_context,
            )
        except Exception as e:
            logger.error(f"Error planning sources: {str(e)}")
            raise HTTPException(status_code=500, detail=str(e))

    @app.post("/enforcement/validate", response_model=ValidationResponse)
    async def validate_response(request: GenAIResponse) -> Dict[str, Any]:
        """
        Validate a GenAI response through the Enforcement module
        
        Checks:
        - All claims are evidence-backed
        - Evidence is approved
        - Output respects scope boundaries
        - No violations of constraints
        
        Returns:
        - Validation decision (allowed/blocked)
        - Reason for blocking (if applicable)
        - Cited evidence
        """
        try:
            logger.info(f"Validating response for session {request.session_id}")

            validation_result = orchestrator.validate_genai_output(
                genai_response=request.response_text,
            )

            return {
                "allowed": validation_result.get("allowed", False),
                "reason": validation_result.get("blocking_response", {}).get("reason"),
                "cited_evidence": validation_result.get("cited_evidence", []),
            }

        except Exception as e:
            logger.error(f"Error validating response: {str(e)}")
            raise HTTPException(status_code=500, detail=str(e))

    @app.get("/session/{session_id}/summary")
    async def get_session_summary(session_id: str) -> Dict[str, Any]:
        """
        Get summary of a RAG session
        
        Returns:
        - Session statistics
        - Evidence retrieved
        - Validations performed
        - Processing metrics
        """
        try:
            summary = orchestrator.get_session_summary()
            
            return {
                "session_id": session_id,
                "summary": summary,
            }

        except Exception as e:
            logger.error(f"Error retrieving session summary: {str(e)}")
            raise HTTPException(status_code=500, detail=str(e))

    @app.get("/modules/status")
    async def get_modules_status() -> Dict[str, Any]:
        """
        Get status of all 7 RAG modules
        
        Returns status and configuration of:
        1. Director - Workflow controller
        2. Helpers - Retrieval tools
        3. Helpers_Utils - Safety validation
        4. Booster - Context packager
        5. Buckets - Evidence store
        6. Enforcement - Gatekeeper
        7. StoryGame - Operator interaction
        """
        try:
            return {
                "director": {"status": "active", "mode": "decision_tree"},
                "helpers": {"status": "active", "repository": "QdrantMongoRepository" if isinstance(orchestrator.helpers.repository, QdrantMongoRepository) else "MongoDB (mock)"},
                "helpers_utils": {"status": "active", "validation_level": "normal"},
                "booster": {"status": "active", "max_tokens": RAGConfig.BOOSTER_CONFIG.get("max_evidence_tokens")},
                "buckets": {"status": "active", "session_count": 1},
                "enforcement": {"status": "active", "strictness": "normal"},
                "storygame": {"status": "active", "clarification_enabled": True},
            }

        except Exception as e:
            logger.error(f"Error getting module status: {str(e)}")
            raise HTTPException(status_code=500, detail=str(e))

    # ==================== WebSocket Endpoints ====================

    @app.websocket("/ws/rag-stream")
    async def websocket_rag_stream(websocket: WebSocket):
        """
        WebSocket for streaming RAG operations
        
        Allows real-time monitoring of:
        - Retrieval progress
        - Validation decisions
        - Operator interactions
        """
        await websocket.accept()
        
        try:
            while True:
                data = await websocket.receive_json()
                
                # Process streaming request
                query = data.get("query")
                user_context = data.get("user_context")
                
                # Stream results back
                await websocket.send_json({
                    "status": "processing",
                    "message": f"Processing: {query[:50]}",
                })
                
                result = orchestrator.process_request(query, user_context)
                
                await websocket.send_json({
                    "status": "complete",
                    "result": result,
                })

        except RetrievalError as e:
            await websocket.send_json({"status": "error", "code": e.code, "message": str(e)})
            await websocket.close(code=1011)
        except Exception as e:
            logger.error(f"WebSocket error: {str(e)}")
            await websocket.close(code=1000)


else:
    # Create dummy app if FastAPI not available
    app = None
    logger.warning("FastAPI not available, API service disabled")


if __name__ == "__main__":
    if FASTAPI_AVAILABLE:
        import uvicorn

        config = RAGConfig()
        uvicorn.run(
            "app:app",
            host=config.API_CONFIG["host"],
            port=config.API_CONFIG["port"],
            workers=config.API_CONFIG["workers"],
            reload=True,
        )
    else:
        logger.error("FastAPI required. Install with: pip install fastapi uvicorn")
