"""
RAG Orchestrator - Main entry point for the 7-module RAG pipeline

Orchestrates all 7 modules:
1. Director - Decides if RAG is needed
2. Helpers - Retrieves information
3. Helpers_Utils - Validates and normalizes
4. Booster - Packages evidence
5. Buckets - Stores evidence
6. Enforcement - Validates outputs
7. StoryGame - Improves interaction

This class manages data flow and coordinates between modules.
"""

import logging
import os
from typing import Dict, Any, List, Optional
from datetime import datetime
import uuid

try:
    from .director import Director
    from .helpers import Helpers, MockMongoRepository
    from .helpers_utils import HelpersUtils
    from .booster import Booster
    from .buckets import Buckets
    from .enforcement import Enforcement
    from .storygame import StoryGame
    from .config import RAGConfig
    from .repository import QdrantMongoRepository
except ImportError:
    # Support running as a top-level module (e.g. `uvicorn app:app`).
    from director import Director
    from helpers import Helpers, MockMongoRepository
    from helpers_utils import HelpersUtils
    from booster import Booster
    from buckets import Buckets
    from enforcement import Enforcement
    from storygame import StoryGame
    from config import RAGConfig
    from repository import QdrantMongoRepository

logger = logging.getLogger(__name__)


class RAGOrchestrator:
    """
    Main orchestrator that coordinates all 7 RAG modules
    
    Attributes:
        session_id: Unique session identifier
        director: Workflow controller
        helpers: Retrieval tools
        helpers_utils: Safety validation
        booster: Context packager
        buckets: Evidence store
        enforcement: Output gatekeeper
        storygame: Operator interaction
    """

    def __init__(self, config: Dict[str, Any] = None, repository=None):
        """
        Initialize RAG Pipeline Orchestrator
        
        Args:
            config: RAG configuration dictionary
        """
        self.session_id = str(uuid.uuid4())
        self.config = config or RAGConfig.__dict__
        self.pipeline_start_time = datetime.now()
        self._repository = repository

        # Initialize all 7 modules
        self._init_modules()

        logger.info(f"Initialized RAGOrchestrator with session {self.session_id}")

    def _init_modules(self) -> None:
        """Initialize all 7 RAG modules"""
        # 1. Director - Workflow Controller
        self.director = Director(config=self.config.get("director", {}))

        # 2. Helpers_Utils - Safety & Normalization (initialized first for use by Helpers)
        self.helpers_utils = HelpersUtils(
            config=self.config.get("safety_policy", RAGConfig.SAFETY_POLICY),
            validation_level="normal",
        )

        # 3. Helpers - Retrieval Tools
        mode = os.getenv("RAG_REPOSITORY", "mock").strip().lower()
        if mode not in {"mock", "qdrant"}:
            raise ValueError("RAG_REPOSITORY must be mock or qdrant")
        repository = self._repository
        if repository is None:
            repository = QdrantMongoRepository() if mode == "qdrant" else MockMongoRepository(self.config)
        if isinstance(repository, QdrantMongoRepository):
            self.director.config = {**self.director.config, "result_limit": repository.settings.top_k}
        self.helpers = Helpers(
            repository=repository,
            config=self.config.get("retrieval_config", RAGConfig.RETRIEVAL_CONFIG),
            helpers_utils=self.helpers_utils,
        )

        # 4. Booster - Context Packager
        self.booster = Booster(config=self.config.get("booster_config", RAGConfig.BOOSTER_CONFIG))

        # 5. Buckets - Session Evidence Store
        self.buckets = Buckets(
            session_id=self.session_id,
            scope_context={},
            config=self.config.get("buckets_config", RAGConfig.BUCKETS_CONFIG),
        )

        # 6. Enforcement - Gatekeeper
        self.enforcement = Enforcement(
            config=self.config.get("enforcement_config", RAGConfig.ENFORCEMENT_CONFIG),
            enforcement_level="normal",
        )
        self.enforcement.evidence_store = self.buckets  # Inject buckets reference

        # 7. StoryGame - Operator-Friendly Interaction
        self.storygame = StoryGame(config=self.config.get("storygame_config", RAGConfig.STORYGAME_CONFIG))

        logger.info("All 7 RAG modules initialized successfully")

    def process_request(
        self,
        user_query: str,
        user_context: Dict[str, Any],
    ) -> Dict[str, Any]:
        """
        Process a user request through the complete RAG pipeline
        
        Args:
            user_query: User's question or request
            user_context: User context (tenant, plant, asset, role)
            
        Returns:
            Dictionary with RAG decision and results
        """
        logger.info(f"Processing request: {user_query[:100]}")
        request_start = datetime.now()

        # Update buckets scope
        self.buckets.update_scope(user_context)

        # ========== Module 1: DIRECTOR ==========
        # Analyze request and decide if RAG is needed
        director_decision = self.director.analyze_request(user_query, user_context)
        
        if not director_decision.get("rag_needed", False):
            logger.info("RAG not needed, passing request through without retrieval")
            return {
                "session_id": self.session_id,
                "rag_triggered": False,
                "reason": director_decision.get("reason"),
            }

        # ========== Module 2: HELPERS ==========
        # Retrieve evidence based on director's parameters
        retrieval_params = director_decision.get("retrieval_params", {})
        
        if retrieval_params.get("strategy") == "semantic_search":
            raw_evidence = self.helpers.rag_search(
                query=retrieval_params.get("query_text"),
                filters=retrieval_params.get("scope"),
                limit=retrieval_params.get("retrieval_options", {}).get("limit"),
            )
        elif retrieval_params.get("strategy") == "asset_specific" and isinstance(self.helpers.repository, QdrantMongoRepository):
            # Current documents have plant-level slots, not machine-level attachments.
            # Use the original question and full authorized scope, never the unscoped asset API.
            raw_evidence = self.helpers.rag_search(
                query=user_query, filters=retrieval_params.get("scope"),
                limit=self.helpers.repository.settings.top_k,
            )
        elif retrieval_params.get("strategy") == "asset_specific":
            asset_ids = user_context.get("asset_ids", [])
            raw_evidence = []
            for asset_id in asset_ids:
                raw_evidence.extend(self.helpers.rag_get_by_asset(asset_id))
        else:
            # Fallback to semantic search
            raw_evidence = self.helpers.rag_search(
                query=retrieval_params.get("query_text"),
                filters=retrieval_params.get("scope"),
            )

        logger.info(f"Helpers retrieved {len(raw_evidence)} evidence cards")

        # ========== Module 3: HELPERS_UTILS ==========
        # Validation already applied in Helpers, but we can leverage it here
        validated_evidence = self.helpers_utils.validate_cards(raw_evidence)
        logger.info(f"Helpers_Utils validated {len(validated_evidence)} cards")

        # ========== Module 4: BOOSTER ==========
        # Package evidence into compact format for GenAI
        packaged_evidence = self.booster.package_evidence(validated_evidence)
        logger.info(f"Booster packaged {len(packaged_evidence)} evidence cards")

        # ========== Module 5: BUCKETS ==========
        # Store evidence for session reuse
        evidence_dicts = [card.to_dict() for card in packaged_evidence]
        self.buckets.store_evidence(evidence_dicts)
        self.buckets.record_query(retrieval_params, len(packaged_evidence))
        logger.info(f"Buckets stored {len(packaged_evidence)} evidence cards")

        # Compile evidence for GenAI prompt
        evidence_prompt = self.booster.compile_evidence_prompt(packaged_evidence)

        # ========== Module 7: STORYGAME ==========
        # Check if clarification is needed
        has_ambiguity, clarification = self.storygame.detect_ambiguity(
            validated_evidence,
            user_context,
        )

        clarification_msg = None
        if has_ambiguity and clarification:
            logger.info(f"Ambiguity detected, preparing clarification question")
            clarification_msg = self.storygame.ask_clarification(clarification)

        # Prepare response for GenAI integration point
        result = {
            "session_id": self.session_id,
            "rag_triggered": True,
            "trigger": director_decision.get("trigger"),
            "retrieval_strategy": director_decision.get("strategy"),
            "evidence": {
                "count": len(packaged_evidence),
                "cards": evidence_dicts,
                "prompt_format": evidence_prompt,
            },
            "clarification_needed": has_ambiguity,
            "clarification_question": clarification_msg,
            "retrieval_stats": {
                "raw_results": len(raw_evidence),
                "validated": len(validated_evidence),
                "packaged": len(packaged_evidence),
            },
            "processing_time_ms": (datetime.now() - request_start).total_seconds() * 1000,
        }

        return result

    def validate_genai_output(
        self,
        genai_response: str,
        user_scope: Dict[str, Any] = None,
    ) -> Dict[str, Any]:
        """
        Validate GenAI-generated response through enforcement module
        
        Args:
            genai_response: GenAI-generated response text
            user_scope: User scope for validation
            
        Returns:
            Enforcement decision
        """
        logger.info(f"Validating GenAI output ({len(genai_response)} chars)")

        # Get evidence from this session's buckets
        evidence_available = self.buckets.get_all_evidence()

        # ========== Module 6: ENFORCEMENT ==========
        # Validate response against evidence and policies
        decision = self.enforcement.validate_output(
            genai_output=genai_response,
            evidence_available=evidence_available,
            user_scope=user_scope,
        )

        if not decision.allowed:
            logger.warning(f"Output blocked: {decision.reason}")
            blocking_response = self.enforcement.block_output(
                reason=decision.reason,
                blocking_reason=decision.blocking_reason,
            )
            return {
                "allowed": False,
                "blocking_response": blocking_response,
                "enforcement_decision": decision.to_dict(),
            }

        logger.info(f"Output approved with citations: {decision.cited_evidence}")
        return {
            "allowed": True,
            "cited_evidence": decision.cited_evidence,
            "enforcement_decision": decision.to_dict(),
        }

    def get_session_summary(self) -> Dict[str, Any]:
        """
        Get complete summary of this RAG session
        
        Returns:
            Dictionary with session analytics
        """
        session_duration = (datetime.now() - self.pipeline_start_time).total_seconds()

        return {
            "session_id": self.session_id,
            "duration_seconds": session_duration,
            "buckets_stats": self.buckets.get_session_stats(),
            "retrieval_stats": self.helpers.get_retrieval_stats(),
            "validation_report": self.helpers_utils.get_validation_report(),
            "enforcement_report": self.enforcement.get_enforcement_report(),
            "operator_insights": self.storygame.get_operator_insights(),
        }

    def export_session_bundle(self) -> Dict[str, Any]:
        """
        Export complete session evidence bundle
        
        Returns:
            Job evidence bundle with all artifacts
        """
        logger.info(f"Exporting session bundle {self.session_id}")
        
        return {
            "session_id": self.session_id,
            "timestamp": datetime.now().isoformat(),
            "evidence_bundle": self.buckets.export_session_bundle(),
            "session_summary": self.get_session_summary(),
        }
