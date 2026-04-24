"""
Director Module - Workflow Controller

Decides when RAG is needed by analyzing context and routing to appropriate
retrieval strategies. Determines retrieval scope and parameters.

Responsibilities:
- Classify incoming requests and determine RAG necessity
- Specify retrieval parameters (query, assets, document types, filters)
- Pass context to Helpers with clear intent
- Coordinate with StoryGame for interactive scenarios
"""

import logging
from typing import Dict, Any, List, Optional
from enum import Enum

logger = logging.getLogger(__name__)


class RAGTrigger(Enum):
    """Enumeration of RAG trigger types"""
    EXPLANATION = "explanation"  # Need SOPs or incident patterns
    RECOMMENDATION = "recommendation"  # Need constraints, playbooks, outcomes
    LOGIC_TEMPLATE = "logic_template"  # Need reference documents
    CLARIFICATION = "clarification"  # Need related information
    JUSTIFICATION = "justification"  # Need documented reasoning
    NONE = "none"  # RAG not needed


class RetrievalStrategy(Enum):
    """Enumeration of retrieval strategies"""
    SEMANTIC_SEARCH = "semantic_search"  # ragSearch(query, filters)
    ASSET_SPECIFIC = "asset_specific"  # ragGetByAsset(asset_id, doc_type)
    INCIDENT_PATTERN = "incident_pattern"  # ragGetByIncident(pattern, filters)
    HYBRID = "hybrid"  # Combine multiple strategies


class Director:
    """
    Workflow Controller - Decides when RAG is needed and routes appropriately
    
    Attributes:
        config: RAG configuration
        decision_rules: Rules for RAG trigger detection
    """

    def __init__(self, config: Dict[str, Any] = None):
        """
        Initialize Director
        
        Args:
            config: RAG configuration
        """
        self.config = config or {}
        self.decision_rules = self._init_decision_rules()
        self.request_history = []

        logger.info("Initialized Director (workflow controller)")

    def _init_decision_rules(self) -> Dict[str, Any]:
        """Initialize decision rules for RAG triggers"""
        return {
            "explanation": {
                "keywords": ["why", "how", "explain", "understand", "procedure", "sop", "incident"],
                "requires_rag": True,
                "strategy": RetrievalStrategy.SEMANTIC_SEARCH,
            },
            "recommendation": {
                "keywords": ["recommend", "suggest", "best", "should", "approach"],
                "requires_rag": True,
                "strategy": RetrievalStrategy.HYBRID,
            },
            "troubleshooting": {
                "keywords": ["error", "issue", "problem", "fault", "fail", "anomaly"],
                "requires_rag": True,
                "strategy": RetrievalStrategy.INCIDENT_PATTERN,
            },
            "procedure": {
                "keywords": ["steps", "process", "execute", "run", "configure"],
                "requires_rag": True,
                "strategy": RetrievalStrategy.ASSET_SPECIFIC,
            },
        }

    def analyze_request(
        self,
        request_text: str,
        user_context: Dict[str, Any],
    ) -> Dict[str, Any]:
        """
        Analyze incoming request to determine RAG necessity
        
        Args:
            request_text: User's request or query
            user_context: Context about user (role, tenant, plant, asset)
            
        Returns:
            Analysis result with RAG decision and parameters
        """
        logger.info(f"Analyzing request: {request_text[:100]}")

        # Detect RAG trigger
        trigger = self._detect_trigger(request_text)
        
        if trigger == RAGTrigger.NONE:
            logger.info("RAG not triggered for this request")
            return {
                "rag_needed": False,
                "trigger": RAGTrigger.NONE.value,
                "reason": "Request does not require knowledge retrieval",
            }

        # Determine retrieval strategy
        strategy = self._determine_strategy(request_text, trigger)
        
        # Build retrieval parameters
        retrieval_params = self._build_retrieval_params(
            request_text,
            user_context,
            trigger,
            strategy,
        )

        decision = {
            "rag_needed": True,
            "trigger": trigger.value,
            "strategy": strategy.value,
            "retrieval_params": retrieval_params,
            "user_context": user_context,
            "confidence": 0.85,
        }

        # Record decision
        self.request_history.append({
            "request": request_text,
            "decision": decision,
        })

        logger.info(f"RAG triggered: {trigger.value} with strategy {strategy.value}")
        return decision

    def _detect_trigger(self, request_text: str) -> RAGTrigger:
        """
        Detect which RAG trigger applies to request
        
        Args:
            request_text: User request
            
        Returns:
            RAGTrigger enum value
        """
        request_lower = request_text.lower()

        # Check for explanation trigger
        explanation_keywords = ["why", "how", "explain", "understand", "procedure", "sop"]
        if any(kw in request_lower for kw in explanation_keywords):
            return RAGTrigger.EXPLANATION

        # Check for recommendation trigger
        recommendation_keywords = ["recommend", "suggest", "best", "should", "optimal"]
        if any(kw in request_lower for kw in recommendation_keywords):
            return RAGTrigger.RECOMMENDATION

        # Check for troubleshooting trigger
        troubleshooting_keywords = ["error", "issue", "problem", "fault", "fail", "anomaly"]
        if any(kw in request_lower for kw in troubleshooting_keywords):
            return RAGTrigger.CLARIFICATION  # Clarify symptoms

        # Check for logic template trigger
        template_keywords = ["template", "standard", "reference", "pattern"]
        if any(kw in request_lower for kw in template_keywords):
            return RAGTrigger.LOGIC_TEMPLATE

        # Check for justification trigger
        justification_keywords = ["approved", "valid", "compliant", "documented", "evidence"]
        if any(kw in request_lower for kw in justification_keywords):
            return RAGTrigger.JUSTIFICATION

        return RAGTrigger.NONE

    def _determine_strategy(self, request_text: str, trigger: RAGTrigger) -> RetrievalStrategy:
        """
        Determine optimal retrieval strategy for request
        
        Args:
            request_text: User request
            trigger: RAG trigger type
            
        Returns:
            RetrievalStrategy enum value
        """
        request_lower = request_text.lower()

        # Asset-specific retrieval if asset ID mentioned
        if any(token in request_lower for token in ["sku", "equipment", "device", "line", "unit"]):
            return RetrievalStrategy.ASSET_SPECIFIC

        # Incident pattern if troubleshooting
        if trigger == RAGTrigger.CLARIFICATION:
            return RetrievalStrategy.INCIDENT_PATTERN

        # Semantic search for explanations and recommendations
        if trigger in [RAGTrigger.EXPLANATION, RAGTrigger.RECOMMENDATION]:
            return RetrievalStrategy.SEMANTIC_SEARCH

        # Hybrid for complex scenarios
        return RetrievalStrategy.HYBRID

    def _build_retrieval_params(
        self,
        request_text: str,
        user_context: Dict[str, Any],
        trigger: RAGTrigger,
        strategy: RetrievalStrategy,
    ) -> Dict[str, Any]:
        """
        Build retrieval parameters for Helpers module
        
        Args:
            request_text: User request
            user_context: User context (tenant, plant, asset, role)
            trigger: RAG trigger type
            strategy: Retrieval strategy
            
        Returns:
            Dictionary with retrieval parameters
        """
        params = {
            "query_text": request_text,
            "strategy": strategy.value,
            "trigger": trigger.value,
            "scope": {
                "tenant_id": user_context.get("tenant_id"),
                "plant_id": user_context.get("plant_id"),
                "asset_ids": user_context.get("asset_ids", []),
                "user_role": user_context.get("user_role", "operator"),
            },
            "retrieval_options": {
                "limit": self.config.get("result_limit", 5),
                "threshold": self.config.get("similarity_threshold", 0.7),
                "timeout_ms": self.config.get("timeout_ms", 2000),
            },
        }

        # Customize parameters based on strategy
        if strategy == RetrievalStrategy.ASSET_SPECIFIC:
            params["asset_focused"] = True
            params["doc_types"] = ["sop", "procedure", "constraint", "specification"]
        elif strategy == RetrievalStrategy.INCIDENT_PATTERN:
            params["doc_types"] = ["incident", "troubleshooting", "resolution"]
        elif strategy == RetrievalStrategy.SEMANTIC_SEARCH:
            params["doc_types"] = ["sop", "playbook", "procedure", "guideline"]

        # Add approval status filter
        params["approval_status"] = ["approved", "active"]
        params["exclude_deprecated"] = True

        logger.debug(f"Built retrieval params: {params}")
        return params

    def get_decision_history(self) -> List[Dict[str, Any]]:
        """
        Get history of RAG decisions
        
        Returns:
            List of decision records
        """
        return self.request_history

    def should_clarify(self, response_context: Dict[str, Any]) -> bool:
        """
        Determine if response warrants clarifying questions
        
        Args:
            response_context: Context about generated response
            
        Returns:
            True if clarifying questions should be asked
        """
        evidence_count = len(response_context.get("evidence", []))
        ambiguity_score = response_context.get("ambiguity_score", 0)

        # Ask for clarification if multiple conflicting evidence exist
        if evidence_count > 1 and ambiguity_score > 0.5:
            return True

        # Ask if response affects multiple assets/modes
        if response_context.get("affects_multiple_variants", False):
            return True

        return False
