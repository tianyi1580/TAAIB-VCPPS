"""
Enforcement Module - Gatekeeper

Acts as the final safety gatekeeper ensuring all GenAI outputs cite evidence
references and blocking outputs that violate approval and scope policies.

Responsibilities:
- Validate GenAI output before delivery to operators
- Verify all claims are evidence-backed
- Block non-compliant outputs with clear messaging
- Maintain enforcement logs for compliance
- Coordinate with Director on scope changes
"""

import logging
import re
from typing import Dict, Any, List, Optional, Tuple
from enum import Enum

logger = logging.getLogger(__name__)


class EnforcementLevel(Enum):
    """Enforcement strictness levels"""
    STRICT = "strict"  # Block everything questionable
    NORMAL = "normal"  # Standard enforcement
    PERMISSIVE = "permissive"  # Only block clear violations


class BlockingReason(Enum):
    """Categories of blocking reasons"""
    NO_EVIDENCE = "no_evidence"
    UNAPPROVED_REFERENCE = "unapproved_reference"
    SCOPE_VIOLATION = "scope_violation"
    DEPRECATED_PROCEDURE = "deprecated_procedure"
    CONSTRAINT_VIOLATION = "constraint_violation"
    BEYOND_EVIDENCE = "beyond_evidence"
    UNVERIFIABLE = "unverifiable"


class EnforcementDecision:
    """Result of enforcement check"""

    def __init__(
        self,
        allowed: bool,
        reason: str = None,
        blocking_reason: BlockingReason = None,
        cited_evidence: List[str] = None,
        issues: List[str] = None,
    ):
        self.allowed = allowed
        self.reason = reason
        self.blocking_reason = blocking_reason
        self.cited_evidence = cited_evidence or []
        self.issues = issues or []

    def to_dict(self) -> Dict[str, Any]:
        """Convert to dictionary"""
        return {
            "allowed": self.allowed,
            "reason": self.reason,
            "blocking_reason": self.blocking_reason.value if self.blocking_reason else None,
            "cited_evidence": self.cited_evidence,
            "issues": self.issues,
        }


class Enforcement:
    """
    Gatekeeper - Validates GenAI outputs against evidence and policies
    
    Attributes:
        config: Enforcement policy configuration
        evidence_store: Reference to Buckets for evidence lookups
        enforcement_log: Audit log of all decisions
    """

    def __init__(self, config: Dict[str, Any] = None, enforcement_level: str = "normal"):
        """
        Initialize Enforcement
        
        Args:
            config: Enforcement policy configuration
            enforcement_level: Strictness of enforcement
        """
        self.config = config or {}
        self.enforcement_level = EnforcementLevel(enforcement_level)
        self.evidence_store = None  # Injected by orchestrator
        self.enforcement_log = []

        logger.info(f"Initialized Enforcement (level: {enforcement_level})")

    def validate_output(
        self,
        genai_output: str,
        evidence_available: List[Dict[str, Any]],
        user_scope: Dict[str, Any] = None,
    ) -> EnforcementDecision:
        """
        Validate GenAI output against evidence and policies
        
        Args:
            genai_output: Generated AI response text
            evidence_available: Evidence that was provided to GenAI
            user_scope: User scope context
            
        Returns:
            EnforcementDecision with approval or blocking reason
        """
        logger.info(f"Validating GenAI output ({len(genai_output)} chars)")

        # Extract claims from output
        claims = self._extract_claims(genai_output)
        
        if not claims:
            logger.warning("No verifiable claims found in output")
            if self.enforcement_level == EnforcementLevel.STRICT:
                return EnforcementDecision(
                    allowed=False,
                    reason="Output contains no verifiable claims",
                    blocking_reason=BlockingReason.UNVERIFIABLE,
                )

        # Verify each claim against evidence
        cited_evidence = []
        issues = []

        for claim in claims:
            evidence_for_claim = self._find_evidence_for_claim(claim, evidence_available)

            if not evidence_for_claim:
                issues.append(f"Claim has no supporting evidence: {claim[:100]}")
                
                if self.config.get("require_citations", True):
                    logger.warning(f"Blocked: No evidence for claim - {claim[:100]}")
                    return EnforcementDecision(
                        allowed=False,
                        reason=f"Claim lacks evidence: {claim[:100]}",
                        blocking_reason=BlockingReason.NO_EVIDENCE,
                        issues=issues,
                    )
            else:
                # Validate evidence is approved
                evidence_id = evidence_for_claim.get("card_id")
                approval_status = evidence_for_claim.get("metadata", {}).get("approval_status")

                if self.config.get("require_active_approval", True):
                    if approval_status not in ["approved", "active"]:
                        issues.append(f"Evidence {evidence_id} is not approved (status: {approval_status})")
                        
                        if self.config.get("block_unapproved", True):
                            logger.warning(f"Blocked: Unapproved evidence {evidence_id}")
                            return EnforcementDecision(
                                allowed=False,
                                reason=f"References unapproved evidence {evidence_id}",
                                blocking_reason=BlockingReason.UNAPPROVED_REFERENCE,
                                issues=issues,
                            )

                # Check scope alignment
                if user_scope:
                    if not self._check_scope_alignment(evidence_for_claim, user_scope):
                        issues.append(f"Evidence {evidence_id} scope doesn't match user scope")
                        
                        if self.config.get("block_scope_violations", True):
                            logger.warning(f"Blocked: Scope violation with evidence {evidence_id}")
                            return EnforcementDecision(
                                allowed=False,
                                reason=f"Evidence {evidence_id} violates scope boundaries",
                                blocking_reason=BlockingReason.SCOPE_VIOLATION,
                                issues=issues,
                            )

                cited_evidence.append(evidence_id)

        # If we get here, output is approved
        decision = EnforcementDecision(
            allowed=True,
            reason="Output validated against evidence",
            cited_evidence=cited_evidence,
            issues=issues if issues else None,
        )

        # Log decision
        self._log_decision(genai_output, decision)

        logger.info(f"Output approved with {len(cited_evidence)} evidence citations")
        return decision

    def _extract_claims(self, text: str) -> List[str]:
        """
        Extract verifiable claims from text
        
        Args:
            text: Output text
            
        Returns:
            List of extracted claims
        """
        claims = []
        
        # Split by sentences
        sentences = re.split(r"[.!?]+", text)
        
        for sentence in sentences:
            sentence = sentence.strip()
            
            # Filter out meta-text and metadata
            if len(sentence) > 10 and not re.match(r"^(note|citation|reference|source):", sentence, re.IGNORECASE):
                claims.append(sentence)

        return claims[:20]  # Limit to 20 claims for performance

    def _find_evidence_for_claim(self, claim: str, evidence: List[Dict[str, Any]]) -> Optional[Dict[str, Any]]:
        """
        Find evidence that supports a claim
        
        Args:
            claim: Text claim to verify
            evidence: Available evidence cards
            
        Returns:
            Evidence card dictionary or None
        """
        claim_lower = claim.lower()

        for evidence_card in evidence:
            content = evidence_card.get("content", "").lower()
            snippet = evidence_card.get("snippet", "").lower()
            title = evidence_card.get("title", "").lower()

            # Check for semantic similarity (simple keyword matching for demo)
            if self._claim_matches_evidence(claim_lower, content, snippet, title):
                return evidence_card

        return None

    def _claim_matches_evidence(self, claim: str, content: str, snippet: str, title: str) -> bool:
        """Check if claim is supported by evidence snippets"""
        # Extract key phrases from claim (simple heuristic)
        keywords = claim.split()[:3]  # First 3 words
        
        for keyword in keywords:
            if len(keyword) > 3:  # Only check meaningful words
                if keyword in content or keyword in snippet or keyword in title:
                    return True

        return False

    def _check_scope_alignment(self, evidence: Dict[str, Any], user_scope: Dict[str, Any]) -> bool:
        """Check if evidence is within user's scope"""
        metadata = evidence.get("metadata", {})

        # Check tenant alignment
        if "tenant_id" in user_scope:
            if metadata.get("tenant_id") and metadata.get("tenant_id") != user_scope.get("tenant_id"):
                logger.warning("Scope mismatch: tenant")
                return False

        # Check plant alignment
        if "plant_id" in user_scope:
            if metadata.get("plant_id") and metadata.get("plant_id") != user_scope.get("plant_id"):
                logger.warning("Scope mismatch: plant")
                return False

        return True

    def _log_decision(self, output: str, decision: EnforcementDecision) -> None:
        """Log enforcement decision for audit"""
        self.enforcement_log.append({
            "output_preview": output[:200],
            "decision": decision.to_dict(),
        })

    def block_output(
        self,
        reason: str,
        blocking_reason: BlockingReason,
        user_message: str = None,
    ) -> Dict[str, Any]:
        """
        Generate a blocked output response for user
        
        Args:
            reason: Technical reason for blocking
            blocking_reason: Categorized blocking reason
            user_message: Optional user-friendly message
            
        Returns:
            Dictionary with blocking response
        """
        default_messages = {
            BlockingReason.NO_EVIDENCE: "I cannot provide this recommendation without supporting evidence from approved procedures.",
            BlockingReason.UNAPPROVED_REFERENCE: "The procedure referenced is not currently approved for use.",
            BlockingReason.SCOPE_VIOLATION: "The referenced information is outside your authorized plant/asset scope.",
            BlockingReason.DEPRECATED_PROCEDURE: "The procedure referenced has been retired and is no longer approved.",
            BlockingReason.CONSTRAINT_VIOLATION: "The recommendation would exceed operational constraints in approved procedures.",
            BlockingReason.BEYOND_EVIDENCE: "The recommendation extends beyond what is documented in approved procedures.",
            BlockingReason.UNVERIFIABLE: "I cannot verify this recommendation against available evidence.",
        }

        message = user_message or default_messages.get(blocking_reason, "This output was blocked for safety reasons.")

        response = {
            "blocked": True,
            "reason": reason,
            "blocking_reason": blocking_reason.value,
            "user_message": message,
            "suggestion": "Please contact your supervisor or knowledge management for clarification.",
        }

        logger.warning(f"Output blocked: {reason}")
        return response

    def get_enforcement_report(self) -> Dict[str, Any]:
        """
        Get enforcement audit report
        
        Returns:
            Dictionary with enforcement statistics
        """
        total_decisions = len(self.enforcement_log)
        allowed = sum(1 for log in self.enforcement_log if log["decision"].get("allowed", False))
        blocked = total_decisions - allowed

        return {
            "total_outputs_checked": total_decisions,
            "allowed": allowed,
            "blocked": blocked,
            "block_rate": round(blocked / total_decisions * 100, 1) if total_decisions > 0 else 0,
            "enforcement_level": self.enforcement_level.value,
        }
