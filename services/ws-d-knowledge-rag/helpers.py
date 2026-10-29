"""
Helpers Module - Retrieval Tools

Implements the core retrieval mechanisms providing deterministic helper functions
for fetching information based on queries and asset identifiers.

Responsibilities:
- Execute retrieval queries against knowledge repositories
- Apply Helpers_Utils filters and validations
- Return complete card metadata and source information
- Handle retrieval errors gracefully
- Maintain retrieval performance
"""

import logging
from typing import Dict, Any, List, Optional
from abc import ABC, abstractmethod

logger = logging.getLogger(__name__)


class RetrievalError(Exception):
    """Expected retrieval failure; do not hide it as successful empty evidence."""
    code = "R_UNAVAILABLE"
    status_code = 503


class KnowledgeRepository(ABC):
    """Abstract base for knowledge repositories"""

    @abstractmethod
    def semantic_search(self, query: str, filters: Dict[str, Any], limit: int) -> List[Dict[str, Any]]:
        """Search by semantic similarity"""
        pass

    @abstractmethod
    def get_by_asset(self, asset_id: str, doc_type: str) -> List[Dict[str, Any]]:
        """Retrieve by asset ID"""
        pass

    @abstractmethod
    def get_by_incident(self, pattern: str, filters: Dict[str, Any]) -> List[Dict[str, Any]]:
        """Retrieve incident patterns"""
        pass


class MockMongoRepository(KnowledgeRepository):
    """Mock MongoDB repository for demonstration"""

    def __init__(self, config: Dict[str, Any] = None):
        self.config = config or {}
        self.mock_cards = self._generate_mock_cards()

    def semantic_search(self, query: str, filters: Dict[str, Any], limit: int) -> List[Dict[str, Any]]:
        """Mock semantic search"""
        # In real implementation, would query MongoDB with embeddings
        logger.debug(f"Mock semantic search for '{query}'")
        results = []
        for card in self.mock_cards:
            if len(results) >= limit:
                break
            if self._matches_filters(card, filters):
                results.append(card)
        return results

    def get_by_asset(self, asset_id: str, doc_type: str) -> List[Dict[str, Any]]:
        """Mock asset-specific retrieval"""
        logger.debug(f"Mock retrieval for asset {asset_id}, type {doc_type}")
        return [
            card for card in self.mock_cards
            if card.get("asset_id") == asset_id and card.get("doc_type") == doc_type
        ]

    def get_by_incident(self, pattern: str, filters: Dict[str, Any]) -> List[Dict[str, Any]]:
        """Mock incident pattern retrieval"""
        logger.debug(f"Mock incident search for pattern '{pattern}'")
        return [
            card for card in self.mock_cards
            if "incident" in card.get("doc_type", "").lower()
        ]

    def _matches_filters(self, card: Dict[str, Any], filters: Dict[str, Any]) -> bool:
        """Check if card matches all filters"""
        for key, value in filters.items():
            if key == "approval_status":
                if isinstance(value, list):
                    if card.get(key) not in value:
                        return False
                else:
                    if card.get(key) != value:
                        return False
            else:
                if card.get(key) != value:
                    return False
        return True

    def _generate_mock_cards(self) -> List[Dict[str, Any]]:
        """Generate mock knowledge cards for testing"""
        return [
            {
                "card_id": "SOP-001",
                "title": "Moisture Excursion Response",
                "doc_type": "sop",
                "content": """
1. Check humidity sensors
2. Verify HVAC system operation
3. Isolate affected SKU
4. Caution: Do not exceed 65% humidity
5. Contact plant operations if unresolved
""",
                "asset_id": "SKU-A",
                "plant": "PLANT-001",
                "approval_status": "approved",
                "metadata": {
                    "title": "Moisture Excursion Response",
                    "approval_status": "approved",
                    "plant": "PLANT-001",
                    "version": "2.1",
                },
            },
            {
                "card_id": "INC-042",
                "title": "Previous Moisture Incident - Resolution",
                "doc_type": "incident",
                "content": """
Incident: Moisture spike in Batch Line 2
Root Cause: HVAC filter clogged
Resolution: Replaced filter, humidity normalized in 30 minutes
Caution: Batch in progress was salvageable after drying
""",
                "asset_id": "BATCH-LINE-2",
                "plant": "PLANT-001",
                "approval_status": "active",
                "metadata": {
                    "title": "Previous Moisture Incident - Resolution",
                    "approval_status": "active",
                    "plant": "PLANT-001",
                },
            },
            {
                "card_id": "PROC-115",
                "title": "Approved Procedure - Continuous Process",
                "doc_type": "procedure",
                "content": """
Applicable for: Continuous Mode Operations
Steps:
1. Initiate feed stream
2. Monitor pressure continuously
3. Adjust valve position every 5 minutes
Limits:
- Do not exceed 3.5 bar pressure
- Maintain flow rate between 50-60 L/min
""",
                "asset_id": "SKU-B",
                "plant": "PLANT-001",
                "approval_status": "approved",
                "metadata": {
                    "title": "Approved Procedure - Continuous Process",
                    "approval_status": "approved",
                    "plant": "PLANT-001",
                },
            },
        ]


class Helpers:
    """
    Retrieval Tools - Provides deterministic retrieval functions
    
    Attributes:
        repository: Knowledge repository backend
        config: RAG configuration
        helpers_utils: Safety validation module (injected)
    """

    def __init__(self, repository: KnowledgeRepository = None, config: Dict[str, Any] = None, helpers_utils=None):
        """
        Initialize Helpers
        
        Args:
            repository: Knowledge repository implementation
            config: RAG configuration
            helpers_utils: HelpersUtils for validation
        """
        self.repository = repository or MockMongoRepository(config)
        self.config = config or {}
        self.helpers_utils = helpers_utils  # Injected for validation
        self.retrieval_log = []

        logger.info("Initialized Helpers (retrieval tools)")

    def rag_search(
        self,
        query: str,
        filters: Dict[str, Any] = None,
        limit: int = None,
    ) -> List[Dict[str, Any]]:
        """
        Semantic search retrieval
        
        Args:
            query: Natural language search query
            filters: Scope filters (tenant, plant, approval_status, etc.)
            limit: Maximum results to return
            
        Returns:
            List of relevant knowledge cards
        """
        if limit is None:
            limit = self.config.get("result_limit", 5)
        
        logger.info(f"rag_search called: query='{query}', limit={limit}")

        # Apply default filters
        if filters is None:
            filters = {}
        
        filters = self._apply_default_filters(filters)

        # Remove deprecated by default
        if "exclude_deprecated" not in filters:
            filters["exclude_deprecated"] = True

        try:
            results = self.repository.semantic_search(query, filters, limit)
            
            # Validate results with HelpersUtils if available
            if self.helpers_utils:
                results = self.helpers_utils.validate_cards(results)

            # Log retrieval
            self.retrieval_log.append({
                "method": "rag_search",
                "query": query,
                "result_count": len(results),
            })

            logger.info(f"rag_search returned {len(results)} results")
            return results

        except RetrievalError:
            raise
        except Exception as e:
            logger.error(f"Error in rag_search: {str(e)}")
            return []

    def rag_get_by_asset(
        self,
        asset_id: str,
        doc_type: str = None,
    ) -> List[Dict[str, Any]]:
        """
        Asset-specific retrieval
        
        Args:
            asset_id: Asset identifier
            doc_type: Optional document type filter (sop, procedure, constraint, etc.)
            
        Returns:
            List of documents for the asset
        """
        logger.info(f"rag_get_by_asset: asset_id={asset_id}, doc_type={doc_type}")

        # Normalize asset ID using HelpersUtils if available
        if self.helpers_utils:
            asset_id = self.helpers_utils.normalize_asset_id(asset_id)

        try:
            results = self.repository.get_by_asset(asset_id, doc_type or "")
            
            # Validate results
            if self.helpers_utils:
                results = self.helpers_utils.validate_cards(results)

            self.retrieval_log.append({
                "method": "rag_get_by_asset",
                "asset_id": asset_id,
                "result_count": len(results),
            })

            logger.info(f"rag_get_by_asset returned {len(results)} results")
            return results

        except RetrievalError:
            raise
        except Exception as e:
            logger.error(f"Error in rag_get_by_asset: {str(e)}")
            return []

    def rag_get_by_incident(
        self,
        incident_pattern: str,
        filters: Dict[str, Any] = None,
    ) -> List[Dict[str, Any]]:
        """
        Incident pattern-based retrieval
        
        Args:
            incident_pattern: Pattern to search for (e.g., "moisture excursion")
            filters: Additional filters
            
        Returns:
            List of incident records and resolutions
        """
        logger.info(f"rag_get_by_incident: pattern='{incident_pattern}'")

        if filters is None:
            filters = {}
        
        filters = self._apply_default_filters(filters)

        try:
            results = self.repository.get_by_incident(incident_pattern, filters)
            
            # Validate results
            if self.helpers_utils:
                results = self.helpers_utils.validate_cards(results)

            self.retrieval_log.append({
                "method": "rag_get_by_incident",
                "pattern": incident_pattern,
                "result_count": len(results),
            })

            logger.info(f"rag_get_by_incident returned {len(results)} results")
            return results

        except RetrievalError:
            raise
        except Exception as e:
            logger.error(f"Error in rag_get_by_incident: {str(e)}")
            return []

    def _apply_default_filters(self, filters: Dict[str, Any]) -> Dict[str, Any]:
        """
        Apply default scope filters
        
        Args:
            filters: Input filters
            
        Returns:
            Filters with defaults applied
        """
        # Apply tenant isolation
        if "tenant_id" not in filters:
            filters["tenant_id"] = self.config.get("default_tenant", "DEFAULT")

        # Apply approval status defaults
        if "approval_status" not in filters:
            filters["approval_status"] = ["approved", "active"]

        return filters

    def get_retrieval_stats(self) -> Dict[str, Any]:
        """
        Get retrieval statistics
        
        Returns:
            Dictionary with retrieval metrics
        """
        return {
            "total_retrievals": len(self.retrieval_log),
            "retrieval_log": self.retrieval_log,
        }
