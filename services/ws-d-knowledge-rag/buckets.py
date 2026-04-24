"""
Buckets Module - Session Evidence Store

Stores retrieved knowledge cards as part of the job evidence bundle.
Prevents repeated re-retrieval unless the scope changes.

Responsibilities:
- Track retrieved knowledge cards with full provenance
- Manage evidence lifecycle within session boundaries
- Support evidence eviction when scope changes
- Provide fast evidence lookups for downstream modules
"""

import logging
from typing import Dict, Any, List, Optional
from datetime import datetime, timedelta
import hashlib
import json

logger = logging.getLogger(__name__)


class EvidenceCard:
    """Represents a single knowledge card in the evidence store"""

    def __init__(
        self,
        card_id: str,
        source: str,
        snippet: str,
        metadata: Dict[str, Any],
        retrieved_at: Optional[datetime] = None,
    ):
        self.card_id = card_id
        self.source = source
        self.snippet = snippet
        self.metadata = metadata
        self.retrieved_at = retrieved_at or datetime.now()
        self.access_count = 0
        self.last_accessed = self.retrieved_at

    def to_dict(self) -> Dict[str, Any]:
        """Convert to dictionary representation"""
        return {
            "card_id": self.card_id,
            "source": self.source,
            "snippet": self.snippet,
            "metadata": self.metadata,
            "retrieved_at": self.retrieved_at.isoformat(),
            "access_count": self.access_count,
            "last_accessed": self.last_accessed.isoformat(),
        }

    def access(self) -> None:
        """Record access to this card"""
        self.access_count += 1
        self.last_accessed = datetime.now()


class Buckets:
    """
    Session Evidence Store - Manages evidence caching and lifecycle
    
    Attributes:
        session_id: Unique session identifier
        scope_context: Current scope (tenant, plant, asset)
        evidence_store: In-memory store of evidence cards
        query_history: Track of what's been queried
        config: RAG configuration
    """

    def __init__(self, session_id: str, scope_context: Dict[str, Any] = None, config: Dict[str, Any] = None):
        """
        Initialize Buckets evidence store
        
        Args:
            session_id: Unique session identifier
            scope_context: Current scope parameters
            config: RAG configuration
        """
        self.session_id = session_id
        self.scope_context = scope_context or {}
        self.config = config or {}
        self.evidence_store: Dict[str, EvidenceCard] = {}
        self.query_history: List[Dict[str, Any]] = []
        self.created_at = datetime.now()
        self.last_scope_context = scope_context.copy() if scope_context else {}

        logger.info(f"Initialized Buckets for session {session_id}")

    def store_evidence(self, evidence_cards: List[Dict[str, Any]]) -> None:
        """
        Store multiple evidence cards from a retrieval operation
        
        Args:
            evidence_cards: List of evidence card dictionaries from Helpers
        """
        for card_data in evidence_cards:
            card_id = card_data.get("card_id")
            
            if card_id in self.evidence_store:
                logger.debug(f"Evidence {card_id} already in store, updating access")
                self.evidence_store[card_id].access()
                continue

            card = EvidenceCard(
                card_id=card_id,
                source=card_data.get("source", "unknown"),
                snippet=card_data.get("snippet", ""),
                metadata=card_data.get("metadata", {}),
            )
            
            self.evidence_store[card_id] = card
            logger.debug(f"Stored evidence card {card_id}")

        logger.info(f"Stored {len(evidence_cards)} evidence cards in session {self.session_id}")

    def get_evidence(self, card_id: str) -> Optional[Dict[str, Any]]:
        """
        Retrieve a specific evidence card
        
        Args:
            card_id: Identifier of the evidence card
            
        Returns:
            Evidence card dictionary or None if not found
        """
        if card_id not in self.evidence_store:
            logger.warning(f"Evidence {card_id} not found in store")
            return None

        card = self.evidence_store[card_id]
        card.access()
        
        return card.to_dict()

    def get_all_evidence(self) -> List[Dict[str, Any]]:
        """
        Get all evidence cards stored in this session
        
        Returns:
            List of evidence card dictionaries
        """
        return [card.to_dict() for card in self.evidence_store.values()]

    def search_evidence(self, query: str, metadata_filter: Dict[str, Any] = None) -> List[Dict[str, Any]]:
        """
        Search stored evidence by snippet content or metadata
        
        Args:
            query: Search query string
            metadata_filter: Optional metadata filters
            
        Returns:
            List of matching evidence cards
        """
        results = []
        query_lower = query.lower()

        for card in self.evidence_store.values():
            # Search snippet content
            if query_lower in card.snippet.lower():
                if metadata_filter is None or self._matches_metadata_filter(card.metadata, metadata_filter):
                    results.append(card.to_dict())
                    continue

            # Search source
            if query_lower in card.source.lower():
                if metadata_filter is None or self._matches_metadata_filter(card.metadata, metadata_filter):
                    results.append(card.to_dict())

        logger.info(f"Searched evidence for '{query}', found {len(results)} results")
        return results

    def _matches_metadata_filter(self, metadata: Dict[str, Any], filter_dict: Dict[str, Any]) -> bool:
        """Check if metadata matches all filter criteria"""
        for key, value in filter_dict.items():
            if key not in metadata:
                return False
            if isinstance(value, list):
                if metadata[key] not in value:
                    return False
            else:
                if metadata[key] != value:
                    return False
        return True

    def clear_evidence(self) -> None:
        """Clear all evidence (scope change invalidation)"""
        old_count = len(self.evidence_store)
        self.evidence_store.clear()
        logger.info(f"Cleared {old_count} evidence cards from session {self.session_id}")

    def update_scope(self, new_scope_context: Dict[str, Any]) -> bool:
        """
        Update scope context and invalidate evidence if scope changed
        
        Args:
            new_scope_context: New scope parameters
            
        Returns:
            True if scope changed and evidence was invalidated
        """
        scope_keys = ["tenant_id", "plant_id"]
        scope_changed = any(
            self.last_scope_context.get(key) != new_scope_context.get(key)
            for key in scope_keys
        )

        if scope_changed:
            logger.info(f"Scope change detected, clearing evidence. Old: {self.last_scope_context}, New: {new_scope_context}")
            self.clear_evidence()

        self.scope_context = new_scope_context.copy()
        self.last_scope_context = new_scope_context.copy()
        
        return scope_changed

    def get_session_stats(self) -> Dict[str, Any]:
        """
        Get statistics about this evidence session
        
        Returns:
            Dictionary with session statistics
        """
        total_accesses = sum(card.access_count for card in self.evidence_store.values())
        
        return {
            "session_id": self.session_id,
            "created_at": self.created_at.isoformat(),
            "total_evidence_cards": len(self.evidence_store),
            "total_accesses": total_accesses,
            "scope_context": self.scope_context,
            "queries_executed": len(self.query_history),
        }

    def record_query(self, query_params: Dict[str, Any], result_count: int) -> None:
        """
        Record a retrieval query operation
        
        Args:
            query_params: Parameters used in the query
            result_count: Number of results returned
        """
        self.query_history.append({
            "timestamp": datetime.now().isoformat(),
            "query_params": query_params,
            "result_count": result_count,
        })

    def is_expired(self, ttl_seconds: int = 3600) -> bool:
        """
        Check if session evidence has expired
        
        Args:
            ttl_seconds: Time-to-live in seconds
            
        Returns:
            True if session has expired
        """
        age = (datetime.now() - self.created_at).total_seconds()
        return age > ttl_seconds

    def export_session_bundle(self) -> Dict[str, Any]:
        """
        Export complete session evidence bundle for downstream use
        
        Returns:
            Dictionary containing job evidence bundle
        """
        return {
            "session_id": self.session_id,
            "scope_context": self.scope_context,
            "evidence_cards": self.get_all_evidence(),
            "query_history": self.query_history,
            "session_stats": self.get_session_stats(),
        }
