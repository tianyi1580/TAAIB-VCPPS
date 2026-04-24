"""
RAG Pipeline Configuration

Centralized configuration for all RAG modules including:
- Database connections (MongoDB, InfluxDB)
- Retrieval parameters
- Evidence packaging settings
- Safety policies
- Performance tuning
"""

import os
from typing import Dict, Any
from dotenv import load_dotenv

load_dotenv()


class RAGConfig:
    """RAG Pipeline configuration"""

    # ==================== Database Configuration ====================
    # MongoDB for knowledge base storage
    MONGO_URI = os.getenv("MONGO_URI", "mongodb://localhost:27017")
    MONGO_DB_NAME = os.getenv("MONGO_DB_NAME", "plant_knowledge")
    MONGO_KNOWLEDGE_COLLECTION = "knowledge_cards"
    MONGO_SESSION_COLLECTION = "sessions"

    # InfluxDB for metrics and operational data
    INFLUX_URL = os.getenv("INFLUX_URL", "http://localhost:8086")
    INFLUX_TOKEN = os.getenv("INFLUX_TOKEN", "")
    INFLUX_ORG = os.getenv("INFLUX_ORG", "taaib")
    INFLUX_BUCKET = "metrics"

    # ==================== Scope Parameters ====================
    # Default filters applied automatically
    SCOPE_DEFAULTS = {
        "tenant_id": os.getenv("DEFAULT_TENANT", "DEFAULT"),
        "plant_id": os.getenv("DEFAULT_PLANT", "PLANT_DEFAULT"),
        "approval_status": ["approved", "active"],  # Exclude deprecated by default
        "include_deprecated": False,
    }

    # ==================== Retrieval Tuning ====================
    RETRIEVAL_CONFIG = {
        "similarity_threshold": float(os.getenv("SIMILARITY_THRESHOLD", "0.7")),
        "result_limit": int(os.getenv("RESULT_LIMIT", "5")),
        "timeout_ms": int(os.getenv("RETRIEVAL_TIMEOUT_MS", "2000")),
        "embedding_model": "sentence-transformers/all-MiniLM-L6-v2",
    }

    # ==================== Evidence Packaging (Booster) ====================
    BOOSTER_CONFIG = {
        "max_evidence_tokens": int(os.getenv("MAX_EVIDENCE_TOKENS", "2000")),
        "include_cautions": True,
        "include_approval_history": True,
        "extract_limits": True,
        "extract_steps": True,
        "irrelevant_patterns": [
            "administrative",
            "internal memo",
            "draft",
        ],
    }

    # ==================== Evidence Caching (Buckets) ====================
    BUCKETS_CONFIG = {
        "ttl_seconds": int(os.getenv("EVIDENCE_TTL_SECONDS", "3600")),
        "max_evidence_per_session": 100,
        "scope_change_invalidation": True,
    }

    # ==================== Safety Policies (Helpers_Utils) ====================
    SAFETY_POLICY = {
        "enforce_filters": True,
        "deny_deprecated": True,
        "deny_unapproved": True,
        "require_approval_status": True,
        "redact_fields": [
            "system_credentials",
            "api_keys",
            "internal_ids",
            "employee_names",
        ],
        "tenant_isolation": True,
        "plant_isolation": True,
    }

    # ==================== Enforcement Rules ====================
    ENFORCEMENT_CONFIG = {
        "require_citations": True,
        "allow_partial_citations": False,  # Strict mode
        "block_unapproved": True,
        "block_deprecated": True,
        "block_scope_violations": True,
        "block_unknown_procedures": True,
        "require_active_approval": True,
        "audit_all_decisions": True,
    }

    # ==================== StoryGame Configuration ====================
    STORYGAME_CONFIG = {
        "enable_clarification": True,
        "min_ambiguity_score": 0.5,  # Threshold for asking clarifying questions
        "max_options": 3,  # Maximum options to offer in a clarification
        "enable_context_memory": True,
        "clarification_timeout_s": 30,
    }

    # ==================== Logging Configuration ====================
    LOGGING_CONFIG = {
        "log_level": os.getenv("LOG_LEVEL", "INFO"),
        "log_file": "rag_pipeline.log",
        "log_format": "%(asctime)s - %(name)s - %(levelname)s - %(message)s",
        "audit_file": "rag_audit.log",
    }

    # ==================== API Configuration ====================
    API_CONFIG = {
        "host": os.getenv("RAG_API_HOST", "0.0.0.0"),
        "port": int(os.getenv("RAG_API_PORT", "8001")),
        "workers": int(os.getenv("RAG_WORKERS", "4")),
    }

    @classmethod
    def get_scope_context(cls, user_id: str, tenant_id: str, plant_id: str) -> Dict[str, Any]:
        """
        Get scope context for a user
        
        Args:
            user_id: User identifier
            tenant_id: Tenant identifier
            plant_id: Plant identifier
            
        Returns:
            Dictionary with scope context
        """
        return {
            "user_id": user_id,
            "tenant_id": tenant_id,
            "plant_id": plant_id,
            "approval_status": cls.SCOPE_DEFAULTS["approval_status"],
            "include_deprecated": cls.SCOPE_DEFAULTS["include_deprecated"],
        }

    @classmethod
    def is_scope_change(cls, old_scope: Dict[str, Any], new_scope: Dict[str, Any]) -> bool:
        """
        Detect if scope has changed
        
        Args:
            old_scope: Previous scope context
            new_scope: Current scope context
            
        Returns:
            True if scope has changed
        """
        scope_keys = ["tenant_id", "plant_id"]
        return any(
            old_scope.get(key) != new_scope.get(key)
            for key in scope_keys
        )
