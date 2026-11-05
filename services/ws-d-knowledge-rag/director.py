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
import json
from pathlib import Path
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

    def _load_director_rules(self) -> Dict[str, Any]:
        """Load deterministic rules from director_rules.json."""
        rules_path = Path(__file__).resolve().parent / "director_rules.json"
        if rules_path.exists():
            try:
                with open(rules_path, "r", encoding="utf-8") as f:
                    return json.load(f)
            except Exception as e:
                logger.warning(f"Could not parse director_rules.json: {e}")
        return {}

    def plan_sources(
        self,
        question: str,
        context: Optional[Dict[str, Any]] = None,
    ) -> Dict[str, Any]:
        """
        Deterministic reason-coded source plan for the 5-source adapter workbench.
        Does not replace analyze_request(); additive for the Five-Source Workbench.
        """
        rules = self._load_director_rules()
        intent_classes = rules.get("intent_classes", {})
        reason_codes = rules.get("source_reason_codes", {})

        q_lower = (question or "").lower()
        matched_intent = "context_only"
        selected_sources = {"AAS"}
        signoff_all = False

        # Match in priority order
        for intent_name, intent_data in intent_classes.items():
            cues = intent_data.get("cues", [])
            if any(cue.lower() in q_lower for cue in cues):
                matched_intent = intent_name
                selected_sources.update(intent_data.get("selected_sources", []))
                if intent_data.get("signoff_all"):
                    signoff_all = True
                break

        # Check additive cues
        manual_cues = intent_classes.get("manual_lookup", {}).get("cues", [])
        has_doc_cues = any(c.lower() in q_lower for c in manual_cues)
        if matched_intent == "root_cause" and has_doc_cues:
            selected_sources.add("RAG_DOCUMENTS")

        telemetry_cues = intent_classes.get("current_state", {}).get("cues", [])
        has_telemetry_cues = any(c.lower() in q_lower for c in telemetry_cues)
        if matched_intent == "business_consequence" and has_telemetry_cues:
            selected_sources.add("TELEMETRY")
            selected_sources.add("DESCRIPTIVE_AI")

        # Build SourcePlan dictionary
        all_sources = ["AAS", "TELEMETRY", "DESCRIPTIVE_AI", "RAG_DOCUMENTS", "ERP"]
        # A selected source is required unless the intent marks it optional.
        optional_sources = set(intent_classes.get(matched_intent, {}).get("optional_sources", []))
        decisions = []
        for src in all_sources:
            is_selected = (src in selected_sources) or (src == "AAS")
            src_info = reason_codes.get(src, {})
            capability = src_info.get("capability")
            # A question cue may ask for a more specific capability of the same source.
            for alternative, cues in src_info.get("capability_cues", {}).items():
                if any(cue.lower() in q_lower for cue in cues):
                    capability = alternative
                    break
            if signoff_all:
                reason = "SIGNOFF_ALL_SOURCES" if is_selected else src_info.get("skipped", "SKIPPED")
            else:
                reason = src_info.get("selected", "SELECTED") if is_selected else src_info.get("skipped", "SKIPPED")

            decisions.append({
                "source": src,
                "eligible": "eligible",
                "selected": is_selected,
                "reason_code": reason,
                "rationale": f"Deterministic rule selection for {src} under intent {matched_intent}",
                "policy_result": "not_evaluated",
                "freshness_requirement": "unknown",
                "capability": capability if is_selected else None,
                "parameters": {"question": question} if is_selected else {},
                "required": is_selected and src not in optional_sources,
                "contributed": False,
                "state": "ready" if is_selected else "skipped",
            })

        return {
            "intent_class": matched_intent,
            "confidence": 1.0,
            "required_evidence": [d["capability"] for d in decisions if d["selected"] and d["capability"]],
            "decisions": decisions,
            "plan_version": "ws-d-v1",
        }
