"""
Helpers_Utils Module - Safety + Normalization

Enforces safety policies, normalizes asset identifiers, and validates 
retrieved information meets required metadata standards.

Responsibilities:
- Enforce filter policies at retrieval time
- Normalize and validate all inputs to Helpers
- Validate all Helpers output before passing to Booster
- Redact and filter sensitive information
- Maintain validation audit logs
"""

import logging
import re
from typing import Dict, Any, List
from enum import Enum

logger = logging.getLogger(__name__)


class ValidationLevel(Enum):
    """Validation strictness levels"""
    STRICT = "strict"  # Fail on any questionable content
    NORMAL = "normal"  # Standard validation
    PERMISSIVE = "permissive"  # Log warnings but allow


class HelpersUtils:
    """
    Safety and Normalization Module
    
    Attributes:
        config: Safety policy configuration
        validation_level: How strict to be with validation
        redact_fields: Fields to redact from evidence
    """

    def __init__(self, config: Dict[str, Any] = None, validation_level: str = "normal"):
        """
        Initialize HelpersUtils
        
        Args:
            config: Safety policy configuration
            validation_level: Strictness of validation
        """
        self.config = config or {}
        self.validation_level = ValidationLevel(validation_level)
        self.redact_fields = self.config.get("redact_fields", [
            "system_credentials",
            "api_keys",
            "internal_ids",
            "employee_names",
            "social_security_numbers",
        ])
        self.validation_log = []

        logger.info(f"Initialized HelpersUtils (validation level: {validation_level})")

    def apply_default_filters(self, filters: Dict[str, Any]) -> Dict[str, Any]:
        """
        Apply default safety filters to retrieval filters
        
        Args:
            filters: Input filters
            
        Returns:
            Filters with safety defaults applied
        """
        filtered = filters.copy()

        # Enforce tenant isolation
        if self.config.get("tenant_isolation", True):
            if "tenant_id" not in filtered:
                filtered["tenant_id"] = "DEFAULT"
            logger.debug(f"Applied tenant filter: {filtered['tenant_id']}")

        # Enforce plant isolation
        if self.config.get("plant_isolation", True):
            if "plant_id" not in filtered:
                filtered["plant_id"] = "DEFAULT"
            logger.debug(f"Applied plant filter: {filtered['plant_id']}")

        # Exclude deprecated by default
        if self.config.get("deny_deprecated", True):
            if "approval_status" not in filtered:
                filtered["approval_status"] = ["approved", "active"]
            elif "deprecated" in filtered.get("approval_status", []):
                filtered["approval_status"] = [s for s in filtered["approval_status"] if s != "deprecated"]
            logger.debug(f"Applied approval status filter: {filtered.get('approval_status')}")

        return filtered

    def normalize_asset_id(self, asset_id: str) -> str:
        """
        Normalize asset ID to standard format
        
        Args:
            asset_id: Raw asset identifier
            
        Returns:
            Standardized asset ID
        """
        if not asset_id:
            logger.warning("Empty asset ID provided")
            return ""

        # Standardize format variations
        normalized = asset_id.upper().strip()

        # Replace underscores with hyphens
        normalized = normalized.replace("_", "-")

        # Remove spaces
        normalized = normalized.replace(" ", "")

        # Validate format
        if not self._is_valid_asset_id(normalized):
            logger.warning(f"Invalid asset ID format: {asset_id}")
            if self.validation_level == ValidationLevel.STRICT:
                raise ValueError(f"Invalid asset ID: {asset_id}")

        logger.debug(f"Normalized asset ID: {asset_id} → {normalized}")
        return normalized

    def _is_valid_asset_id(self, asset_id: str) -> bool:
        """Check if asset ID is in valid format"""
        # Asset IDs should be alphanumeric with hyphens
        pattern = r"^[A-Z0-9-]{3,}$"
        return bool(re.match(pattern, asset_id))

    def validate_cards(self, cards: List[Dict[str, Any]]) -> List[Dict[str, Any]]:
        """
        Validate all retrieved cards meet safety requirements
        
        Args:
            cards: Raw knowledge cards from repository
            
        Returns:
            Validated cards (invalidated ones removed)
        """
        validated = []

        for card in cards:
            if self._validate_single_card(card):
                # Redact sensitive fields
                sanitized = self._redact_card(card)
                validated.append(sanitized)
            else:
                logger.warning(f"Card validation failed: {card.get('card_id')}")

        logger.info(f"Validated {len(cards)} cards, {len(validated)} passed")
        return validated

    def _validate_single_card(self, card: Dict[str, Any]) -> bool:
        """Validate a single card meets all requirements"""
        # Check required fields exist
        required_fields = ["card_id", "title", "metadata"]
        if not all(field in card for field in required_fields):
            logger.warning(f"Card {card.get('card_id')} missing required fields")
            return False

        metadata = card.get("metadata", {})

        # Check approval status
        approval_status = metadata.get("approval_status", "unknown")
        
        if self.config.get("require_approval_status", True):
            if approval_status not in ["approved", "active", "conditional"]:
                if self.config.get("deny_unapproved", True):
                    logger.warning(f"Card {card.get('card_id')} has unapproved status: {approval_status}")
                    return False

        # Check for deprecated status
        if approval_status == "deprecated" and self.config.get("deny_deprecated", True):
            logger.warning(f"Card {card.get('card_id')} is deprecated")
            return False

        # Validate metadata completeness
        if not self._validate_metadata(metadata):
            logger.warning(f"Card {card.get('card_id')} has invalid metadata")
            return False

        # Log successful validation
        self.validation_log.append({
            "card_id": card.get("card_id"),
            "status": "valid",
            "approval_status": approval_status,
        })

        return True

    def _validate_metadata(self, metadata: Dict[str, Any]) -> bool:
        """Validate metadata completeness"""
        # Check for required metadata fields
        required_metadata = ["title", "approval_status"]  # minimum requirements
        
        for field in required_metadata:
            if field not in metadata or not metadata[field]:
                logger.warning(f"Missing metadata field: {field}")
                return False

        return True

    def _redact_card(self, card: Dict[str, Any]) -> Dict[str, Any]:
        """
        Redact sensitive fields from card before returning
        
        Args:
            card: Knowledge card
            
        Returns:
            Card with sensitive fields redacted
        """
        redacted = card.copy()

        # Redact sensitive content in various fields
        for field in ["content", "metadata", "snippet"]:
            if field in redacted:
                redacted[field] = self._redact_content(redacted[field])

        logger.debug(f"Redacted sensitive fields from {card.get('card_id')}")
        return redacted

    def _redact_content(self, content: Any) -> Any:
        """Redact content recursively"""
        if isinstance(content, str):
            # Redact common patterns
            redacted = content
            
            # Redact credentials
            redacted = re.sub(r"password[:=]\s*\S+", "password=[REDACTED]", redacted, flags=re.IGNORECASE)
            redacted = re.sub(r"api[_-]?key[:=]\s*\S+", "api_key=[REDACTED]", redacted, flags=re.IGNORECASE)
            redacted = re.sub(r"token[:=]\s*\S+", "token=[REDACTED]", redacted, flags=re.IGNORECASE)
            
            # Redact email addresses (but keep partial for logging)
            redacted = re.sub(r"\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Z|a-z]{2,}\b", "[EMAIL REDACTED]", redacted)
            
            return redacted

        elif isinstance(content, dict):
            return {k: self._redact_content(v) for k, v in content.items()}
        
        elif isinstance(content, list):
            return [self._redact_content(item) for item in content]
        
        return content

    def enforce_scope_isolation(self, card: Dict[str, Any], user_scope: Dict[str, Any]) -> bool:
        """
        Verify card respects user's scope boundaries
        
        Args:
            card: Knowledge card
            user_scope: User's scope context (tenant, plant, asset)
            
        Returns:
            True if card is within user's scope
        """
        card_metadata = card.get("metadata", {})

        # Check tenant isolation
        if self.config.get("tenant_isolation", True):
            card_tenant = card_metadata.get("tenant_id")
            user_tenant = user_scope.get("tenant_id")
            if card_tenant and user_tenant and card_tenant != user_tenant:
                logger.warning(f"Scope violation: card tenant {card_tenant} != user tenant {user_tenant}")
                return False

        # Check plant isolation
        if self.config.get("plant_isolation", True):
            card_plant = card_metadata.get("plant_id")
            user_plant = user_scope.get("plant_id")
            if card_plant and user_plant and card_plant != user_plant:
                logger.warning(f"Scope violation: card plant {card_plant} != user plant {user_plant}")
                return False

        return True

    def get_validation_report(self) -> Dict[str, Any]:
        """
        Get validation audit report
        
        Returns:
            Dictionary with validation statistics
        """
        total_validated = len(self.validation_log)
        successful = sum(1 for log in self.validation_log if log.get("status") == "valid")
        
        return {
            "total_validations": total_validated,
            "successful": successful,
            "failed": total_validated - successful,
            "validation_log": self.validation_log,
        }
