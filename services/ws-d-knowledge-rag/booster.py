"""
Booster Module - Context Packager

Converts retrieved knowledge cards into concise, actionable evidence packets
optimized for GenAI context windows.

Responsibilities:
- Extract relevant evidence from retrieved cards
- Remove noise and irrelevant sections
- Highlight critical constraints and safety information
- Format evidence for reliable prompt parsing
- Validate evidence completeness before packaging
"""

import logging
from typing import Dict, Any, List
import re

logger = logging.getLogger(__name__)


class EvidencePacket:
    """Represents a packaged evidence card ready for GenAI consumption"""

    def __init__(
        self,
        card_id: str,
        document_title: str,
        relevant_steps: List[str],
        limits_and_cautions: List[str],
        approval_status: str,
        source_plant: str,
        token_count: int = 0,
    ):
        self.card_id = card_id
        self.document_title = document_title
        self.relevant_steps = relevant_steps
        self.limits_and_cautions = limits_and_cautions
        self.approval_status = approval_status
        self.source_plant = source_plant
        self.token_count = token_count

    def to_formatted_string(self) -> str:
        """Convert to formatted RAG evidence string"""
        lines = [
            f"Plant Knowledge Evidence (RAG):",
            f"Source: [{self.card_id}] - {self.document_title}",
            f"Approval Status: {self.approval_status}",
            f"Plant Context: {self.source_plant}",
            "",
        ]

        if self.limits_and_cautions:
            lines.append("⚠️  CRITICAL LIMITS & CAUTIONS:")
            for caution in self.limits_and_cautions:
                lines.append(f"  • {caution}")
            lines.append("")

        if self.relevant_steps:
            lines.append("Relevant Steps:")
            for i, step in enumerate(self.relevant_steps, 1):
                lines.append(f"  {i}. {step}")
            lines.append("")

        return "\n".join(lines)

    def to_dict(self) -> Dict[str, Any]:
        """Convert to dictionary representation"""
        return {
            "card_id": self.card_id,
            "document_title": self.document_title,
            "relevant_steps": self.relevant_steps,
            "limits_and_cautions": self.limits_and_cautions,
            "approval_status": self.approval_status,
            "source_plant": self.source_plant,
            "token_count": self.token_count,
        }


class Booster:
    """
    Context Packager - Converts raw evidence to optimized packets
    
    Attributes:
        config: Booster configuration including packaging rules
        max_tokens: Maximum tokens per evidence packet
        irrelevant_patterns: Patterns to filter out
    """

    def __init__(self, config: Dict[str, Any] = None):
        """
        Initialize Booster
        
        Args:
            config: Booster configuration
        """
        self.config = config or {}
        self.max_tokens = self.config.get("max_evidence_tokens", 2000)
        self.irrelevant_patterns = self.config.get("irrelevant_patterns", [])
        
        logger.info("Initialized Booster (context packager)")

    def package_evidence(self, raw_cards: List[Dict[str, Any]]) -> List[EvidencePacket]:
        """
        Convert raw retrieved cards to packaged evidence ready for GenAI
        
        Args:
            raw_cards: List of raw knowledge cards from Helpers
            
        Returns:
            List of packaged EvidencePacket objects
        """
        packaged = []
        total_tokens = 0

        for card in raw_cards:
            if total_tokens >= self.max_tokens:
                logger.warning(f"Evidence packaging hit token limit ({self.max_tokens})")
                break

            packet = self._package_single_card(card)
            if packet:
                packaged.append(packet)
                total_tokens += packet.token_count
                logger.debug(f"Packaged card {card.get('card_id')} ({packet.token_count} tokens)")

        logger.info(f"Packaged {len(packaged)} evidence cards ({total_tokens} total tokens)")
        return packaged

    def _package_single_card(self, card: Dict[str, Any]) -> EvidencePacket:
        """
        Package a single evidence card
        
        Args:
            card: Raw knowledge card
            
        Returns:
            Packaged EvidencePacket or None if invalid
        """
        # Validate required fields
        required_fields = ["card_id", "content", "metadata"]
        if not all(field in card for field in required_fields):
            logger.warning(f"Card {card.get('card_id')} missing required fields")
            return None

        card_id = card["card_id"]
        content = card["content"]
        metadata = card["metadata"]

        # Extract relevant sections
        relevant_steps = self._extract_steps(content) if self.config.get("extract_steps", True) else []
        limits_and_cautions = self._extract_cautions(content) if self.config.get("extract_limits", True) else []

        # Token-based truncation
        estimated_tokens = self._estimate_tokens(relevant_steps) + self._estimate_tokens(limits_and_cautions)

        # Create packet
        packet = EvidencePacket(
            card_id=card_id,
            document_title=metadata.get("title", "Unknown Document"),
            relevant_steps=relevant_steps[:5],  # Limit to 5 steps
            limits_and_cautions=limits_and_cautions[:5],  # Limit to 5 cautions
            approval_status=metadata.get("approval_status", "unknown"),
            source_plant=metadata.get("plant", "unknown"),
            token_count=estimated_tokens,
        )

        return packet

    def _extract_steps(self, content: str) -> List[str]:
        """
        Extract procedural steps from content
        
        Args:
            content: Raw content text
            
        Returns:
            List of extracted steps
        """
        steps = []
        
        # Pattern 1: Numbered lists (1. Step, 2. Step, etc.)
        numbered_pattern = r"^\s*\d+\.\s+(.+?)$"
        for match in re.finditer(numbered_pattern, content, re.MULTILINE):
            step = match.group(1).strip()
            if step and not self._is_irrelevant(step):
                steps.append(step)

        # Pattern 2: Bullet points
        bullet_pattern = r"^\s*[-•]\s+(.+?)$"
        if not steps:  # Only if no numbered steps found
            for match in re.finditer(bullet_pattern, content, re.MULTILINE):
                step = match.group(1).strip()
                if step and not self._is_irrelevant(step):
                    steps.append(step)

        # Pattern 3: Headers followed by content
        if not steps:
            lines = content.split("\n")
            for i, line in enumerate(lines):
                if re.search(r"^#+\s+", line):  # Markdown header
                    # Extract next few lines as steps
                    for j in range(i + 1, min(i + 4, len(lines))):
                        next_line = lines[j].strip()
                        if next_line and not self._is_irrelevant(next_line):
                            steps.append(next_line)

        return steps[:10]  # Return maximum 10 steps

    def _extract_cautions(self, content: str) -> List[str]:
        """
        Extract cautions, limits, and warnings from content
        
        Args:
            content: Raw content text
            
        Returns:
            List of extracted cautions
        """
        cautions = []
        
        # Keywords that indicate cautions
        caution_keywords = ["caution", "warning", "limit", "constraint", "must", "cannot", "do not", "prohibited", "restricted"]
        
        lines = content.split("\n")
        for line in lines:
            line_lower = line.lower()
            
            # Check if line contains caution keywords
            if any(kw in line_lower for kw in caution_keywords):
                cleaned = self._clean_line(line)
                if cleaned and len(cleaned) > 10:  # Minimum length
                    cautions.append(cleaned)

        # Also look for lines with specific markers
        for line in lines:
            if line.strip().startswith(("⚠️", "⛔", "🚫", "!", "*")):
                cleaned = self._clean_line(line)
                if cleaned:
                    cautions.append(cleaned)

        return cautions[:10]  # Return maximum 10 cautions

    def _clean_line(self, line: str) -> str:
        """Clean and normalize extracted line"""
        # Remove markdown syntax
        line = re.sub(r"^#+\s+", "", line)  # Remove headers
        line = re.sub(r"^[-•*]\s+", "", line)  # Remove bullets
        line = re.sub(r"^⚠️\s+|^⛔\s+|^🚫\s+", "", line)  # Remove emoji markers
        
        return line.strip()

    def _is_irrelevant(self, text: str) -> bool:
        """Check if text matches irrelevant patterns"""
        text_lower = text.lower()
        return any(pattern in text_lower for pattern in self.irrelevant_patterns)

    def _estimate_tokens(self, items: List[str]) -> int:
        """
        Rough token estimation (1 token ≈ 4 characters)
        
        Args:
            items: List of text items
            
        Returns:
            Estimated token count
        """
        total_chars = sum(len(item) for item in items)
        return max(1, total_chars // 4)

    def compile_evidence_prompt(self, packets: List[EvidencePacket]) -> str:
        """
        Compile packaged evidence into a prompt-ready string
        
        Args:
            packets: List of EvidencePacket objects
            
        Returns:
            Formatted evidence string for prompt injection
        """
        formatted_packets = [packet.to_formatted_string() for packet in packets]
        prompt = "\n---\n".join(formatted_packets)
        
        logger.info(f"Compiled {len(packets)} evidence packets into prompt")
        return prompt

    def validate_evidence(self, packet: EvidencePacket) -> bool:
        """
        Validate evidence packet completeness
        
        Args:
            packet: EvidencePacket to validate
            
        Returns:
            True if packet is valid for use
        """
        # Must have at least steps or cautions
        has_content = len(packet.relevant_steps) > 0 or len(packet.limits_and_cautions) > 0
        
        # Must have valid approval status
        valid_status = packet.approval_status in ["approved", "active", "conditional"]
        
        # Must not be empty
        is_valid = has_content and valid_status
        
        if not is_valid:
            logger.warning(f"Invalid evidence packet {packet.card_id}")
        
        return is_valid
