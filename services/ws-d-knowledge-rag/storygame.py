"""
StoryGame Module - Operator-Friendly Interaction

Enhances user interaction quality by using RAG to ask intelligent, context-aware
clarifying questions that improve decision-making accuracy.

Responsibilities:
- Generate evidence-based clarifying questions
- Detect ambiguity in retrieved evidence
- Offer specific alternatives grounded in knowledge base
- Adapt recommendations based on clarifications
- Enhance operator confidence in AI recommendations
"""

import logging
from typing import Dict, Any, List, Optional, Tuple
from dataclasses import dataclass

logger = logging.getLogger(__name__)


@dataclass
class ClarificationQuestion:
    """Represents a clarifying question to ask the operator"""
    question_text: str
    options: List[str]
    impact: str  # How answering affects the recommendation
    evidence_delta: Dict[str, Any]  # Why different procedures apply
    confidence: float  # Confidence that this question will improve response


class StoryGame:
    """
    Operator-Friendly Interaction - Enhances engagement through smart clarifications
    
    Attributes:
        config: StoryGame configuration
        context_memory: Tracks operator responses within session
        question_history: History of asked questions
    """

    def __init__(self, config: Dict[str, Any] = None):
        """
        Initialize StoryGame
        
        Args:
            config: StoryGame configuration
        """
        self.config = config or {}
        self.context_memory: Dict[str, Any] = {}
        self.question_history: List[Dict[str, Any]] = []

        logger.info("Initialized StoryGame (operator-friendly interaction)")

    def detect_ambiguity(
        self,
        evidence_cards: List[Dict[str, Any]],
        user_context: Dict[str, Any],
    ) -> Tuple[bool, Optional["ClarificationQuestion"]]:
        """
        Detect if retrieved evidence is ambiguous and warrants clarifying questions
        
        Args:
            evidence_cards: Retrieved evidence cards
            user_context: User context (asset, plant, mode, etc.)
            
        Returns:
            Tuple of (has_ambiguity, clarification_question)
        """
        logger.info(f"Detecting ambiguity in {len(evidence_cards)} evidence cards")

        if len(evidence_cards) < 2:
            logger.debug("Only 1 evidence card, no ambiguity to detect")
            return False, None

        # Detect conflicting constraints
        conflicts = self._detect_constraint_conflicts(evidence_cards)
        if conflicts:
            question = self._generate_constraint_clarification(conflicts, evidence_cards)
            if question and question.confidence > self.config.get("min_ambiguity_score", 0.5):
                return True, question

        # Detect asset-specific variations
        asset_variations = self._detect_asset_variations(evidence_cards)
        if asset_variations:
            question = self._generate_asset_clarification(asset_variations, user_context, evidence_cards)
            if question and question.confidence > self.config.get("min_ambiguity_score", 0.5):
                return True, question

        # Detect operational mode variations
        mode_variations = self._detect_mode_variations(evidence_cards)
        if mode_variations:
            question = self._generate_mode_clarification(mode_variations, evidence_cards)
            if question and question.confidence > self.config.get("min_ambiguity_score", 0.5):
                return True, question

        logger.debug("No significant ambiguity detected")
        return False, None

    def _detect_constraint_conflicts(self, evidence_cards: List[Dict[str, Any]]) -> List[Dict[str, Any]]:
        """Detect conflicting constraints across evidence cards"""
        conflicts = []

        for i, card1 in enumerate(evidence_cards):
            for card2 in evidence_cards[i + 1:]:
                # Compare metadata for conflicting approval statuses or procedures
                meta1 = card1.get("metadata", {})
                meta2 = card2.get("metadata", {})

                # Check if they're procedure variants with different constraints
                if (meta1.get("doc_type") == "procedure" and meta2.get("doc_type") == "procedure"):
                    if meta1.get("asset_id") == meta2.get("asset_id"):
                        conflicts.append({
                            "card1": card1,
                            "card2": card2,
                            "type": "same_asset_different_procedures",
                        })

        return conflicts

    def _detect_asset_variations(self, evidence_cards: List[Dict[str, Any]]) -> List[Tuple[str, str]]:
        """Detect if evidence applies to different asset variants"""
        asset_ids = set()

        for card in evidence_cards:
            asset_id = card.get("metadata", {}).get("asset_id")
            if asset_id:
                asset_ids.add(asset_id)

        # If multiple asset IDs, there's variation
        if len(asset_ids) > 1:
            return list(asset_ids)

        return []

    def _detect_mode_variations(self, evidence_cards: List[Dict[str, Any]]) -> List[str]:
        """Detect if evidence applies to different operational modes"""
        modes = set()

        keywords = {
            "batch": ["batch", "batch mode", "discrete"],
            "continuous": ["continuous", "flow", "streaming"],
        }

        for card in evidence_cards:
            content = (card.get("content", "") + card.get("title", "")).lower()

            for mode, keywords_list in keywords.items():
                if any(kw in content for kw in keywords_list):
                    modes.add(mode)

        if len(modes) > 1:
            return list(modes)

        return []

    def _generate_constraint_clarification(
        self,
        conflicts: List[Dict[str, Any]],
        evidence_cards: List[Dict[str, Any]],
    ) -> Optional[ClarificationQuestion]:
        """Generate clarification question for conflicting constraints"""
        
        if not conflicts:
            return None

        conflict = conflicts[0]
        card1 = conflict["card1"]
        card2 = conflict["card2"]

        title1 = card1.get("metadata", {}).get("title", "Procedure 1")
        title2 = card2.get("metadata", {}).get("title", "Procedure 2")

        question = ClarificationQuestion(
            question_text=f"I found two approved procedures for this operation:\n1. {title1}\n2. {title2}\nWhich applies to your situation?",
            options=[title1, title2],
            impact="Using the correct procedure ensures compliance with all constraints",
            evidence_delta={
                "card1_id": card1.get("card_id"),
                "card2_id": card2.get("card_id"),
            },
            confidence=0.8,
        )

        return question

    def _generate_asset_clarification(
        self,
        asset_variations: List[str],
        user_context: Dict[str, Any],
        evidence_cards: List[Dict[str, Any]],
    ) -> Optional[ClarificationQuestion]:
        """Generate clarification question for asset variations"""
        
        if len(asset_variations) < 2:
            return None

        question = ClarificationQuestion(
            question_text=f"I have procedures for multiple SKUs: {', '.join(asset_variations[:3])}. Which equipment are you working with?",
            options=asset_variations[:self.config.get("max_options", 3)],
            impact="Different SKUs have different safety constraints and procedures",
            evidence_delta={"asset_options": asset_variations},
            confidence=0.75,
        )

        return question

    def _generate_mode_clarification(
        self,
        mode_variations: List[str],
        evidence_cards: List[Dict[str, Any]],
    ) -> Optional[ClarificationQuestion]:
        """Generate clarification question for operational mode variations"""
        
        if not mode_variations:
            return None

        question = ClarificationQuestion(
            question_text=f"Is this equipment operating in {mode_variations[0].upper()} or {mode_variations[-1].upper()} mode?",
            options=[mode.upper() for mode in mode_variations],
            impact=f"Procedures differ significantly between {', '.join(mode_variations)} modes",
            evidence_delta={"operational_modes": mode_variations},
            confidence=0.85,
        )

        return question

    def ask_clarification(self, question: ClarificationQuestion) -> Dict[str, Any]:
        """
        Present a clarification question to the operator
        
        Args:
            question: ClarificationQuestion object
            
        Returns:
            Dictionary presenting the question to user
        """
        logger.info(f"Asking clarification: {question.question_text[:100]}")

        response_prompt = {
            "type": "clarification_required",
            "question": question.question_text,
            "options": question.options,
            "help_text": question.impact,
            "timeout_seconds": self.config.get("clarification_timeout_s", 30),
        }

        # Record question
        self.question_history.append({
            "question": question.question_text,
            "confidence": question.confidence,
        })

        return response_prompt

    def process_clarification_response(
        self,
        response: str,
        original_question: ClarificationQuestion,
    ) -> Dict[str, Any]:
        """
        Process operator's response to clarification
        
        Args:
            response: Operator's answer to clarification
            original_question: The ClarificationQuestion that was asked
            
        Returns:
            Updated context for improved recommendation
        """
        logger.info(f"Processing clarification response: {response}")

        # Store in context memory for future use
        if self.config.get("enable_context_memory", True):
            self.context_memory["last_clarification"] = {
                "question": original_question.question_text,
                "response": response,
            }

        return {
            "clarification_accepted": True,
            "response": response,
            "context_updated": True,
            "next_step": "regenerate_recommendation_with_clarification",
        }

    def suggest_templates(self, context: Dict[str, Any]) -> List[str]:
        """
        Suggest response templates based on clarifications
        
        Args:
            context: Operator context with clarifications
            
        Returns:
            List of suggested response templates
        """
        templates = []

        # Example templates
        if context.get("mode") == "batch":
            templates.append("For batch operations: [procedure steps specific to batch mode]")
        elif context.get("mode") == "continuous":
            templates.append("For continuous operations: [procedure steps specific to continuous mode]")

        if context.get("asset_id"):
            templates.append(f"For {context.get('asset_id')}: [asset-specific constraints]")

        return templates

    def get_operator_insights(self) -> Dict[str, Any]:
        """
        Get insights about operator interactions
        
        Returns:
            Dictionary with interaction analytics
        """
        return {
            "total_questions_asked": len(self.question_history),
            "context_memory": self.context_memory,
            "most_common_clarifications": self._find_common_clarifications(),
        }

    def _find_common_clarifications(self) -> List[str]:
        """Find most commonly asked clarifications"""
        from collections import Counter

        questions = [q["question"] for q in self.question_history]
        if not questions:
            return []

        counter = Counter(questions)
        return [q for q, _ in counter.most_common(5)]
