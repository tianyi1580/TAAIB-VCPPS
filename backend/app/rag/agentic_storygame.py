"""
Module 7: AgenticStoryGame (Conversation UX + Clarification Strategy)

The user-facing flow manager that makes the system usable.

In manufacturing, operators and engineers often ask vague questions.
StoryGame ensures the system:
- Asks only the minimal clarifying questions
- Keeps continuity across turns ("we're still talking about Mixing Line 2, last 4 hours")
- Prevents repetitive questioning
- Preserves professional, plant-appropriate tone
- Provides "confidence + evidence" framing, not just answers

StoryGame is:
- The "interaction contract"
- Plus the "human-friendly wrapper" around Director's deterministic state machine
"""

from typing import Dict, Any, List, Optional
from dataclasses import dataclass
from enum import Enum


class ClarificationStrategy(Enum):
    """Strategies for clarifying vague user input."""
    MINIMAL = "minimal"  # Ask only essential questions
    SMART = "smart"      # Use context to infer likely intent
    AGGRESSIVE = "aggressive"  # Ask detailed questions


@dataclass
class ConversationContext:
    """Maintains conversation state across turns."""
    job_id: str
    tenant_id: str
    user_id: str
    
    # Last known context (reused unless explicitly changed)
    last_plant_id: Optional[str] = None
    last_line_id: Optional[str] = None
    last_machine_id: Optional[str] = None
    last_time_window: Optional[Dict[str, str]] = None
    
    # Interaction history
    turns: List[Dict[str, Any]] = None
    pending_clarifications: List[Dict[str, Any]] = None
    
    def __post_init__(self):
        if self.turns is None:
            self.turns = []
        if self.pending_clarifications is None:
            self.pending_clarifications = []


class ClarificationEngine:
    """Engine for asking clarifying questions."""
    
    MINIMAL_QUESTIONS = [
        "Which machine / asset are you asking about?",
        "What time period are you interested in?",
        "Are you asking me to explain, recommend, or draft logic?"
    ]
    
    @staticmethod
    def extract_entities(user_input: str) -> Dict[str, Any]:
        """
        Extract entities from user input (machines, times, goals, etc.).
        
        Args:
            user_input: Raw user question/statement
        
        Returns:
            Dict with extracted entities
        """
        entities = {
            "machines": [],
            "time_references": [],
            "goals": [],
            "keywords": []
        }
        
        # Simple pattern matching (in production, use NER)
        import re
        
        # Find all-caps words (likely machine names)
        machine_pattern = r'\b[A-Z]{2,3}[0-9]{1,5}\b'
        entities["machines"] = re.findall(machine_pattern, user_input)
        
        # Time references
        time_keywords = ["hour", "minute", "day", "week", "last", "past", "today", "yesterday"]
        entities["time_references"] = [w for w in time_keywords if w.lower() in user_input.lower()]
        
        # Goals
        goal_keywords = ["explain", "recommend", "draft", "reduce", "improve", "fix", "drop", "increase"]
        entities["goals"] = [w for w in goal_keywords if w.lower() in user_input.lower()]
        
        # Keywords
        entities["keywords"] = user_input.lower().split()
        
        return entities
    
    @staticmethod
    def infer_request_type(user_input: str) -> str:
        """
        Infer the request type from user input.
        
        Args:
            user_input: User question
        
        Returns:
            Request type: "explain", "recommend", "draft_logic"
        """
        lower = user_input.lower()
        
        if "draft" in lower or "create" in lower or "generate" in lower:
            return "draft_logic"
        elif "change" in lower or "improve" in lower or "fix" in lower or "suggest" in lower:
            return "recommend"
        else:
            return "explain"
    
    @staticmethod
    def generate_clarification_prompt(
        missing_fields: List[str],
        strategy: ClarificationStrategy = ClarificationStrategy.MINIMAL
    ) -> str:
        """
        Generate a clarification prompt for missing context.
        
        Args:
            missing_fields: List of missing scope fields
            strategy: Clarification strategy to use
        
        Returns:
            Clarification question(s)
        """
        
        field_messages = {
            "plant_id": "Which plant? (e.g., Grain & Cereals Plant)",
            "line_id": "Which production line? (e.g., Mixing Line 2)",
            "machine_ids": "Which machine(s)? (e.g., Mixer_01, Pump_03)",
            "time_window": "What time period? (e.g., last 2 hours, today)",
            "sku_context": "Which product/SKU? (optional)",
            "request_type": "What would you like me to do? (explain / recommend / draft logic)"
        }
        
        if strategy == ClarificationStrategy.MINIMAL:
            # Ask only essential fields
            questions = [field_messages.get(f, f) for f in missing_fields[:3]]
        elif strategy == ClarificationStrategy.SMART:
            # Ask but provide context hints
            questions = [
                f"{field_messages.get(f, f)} (We last talked about: <auto-fill>)"
                for f in missing_fields
            ]
        else:  # AGGRESSIVE
            # Ask detailed questions
            questions = [
                f"{field_messages.get(f, f)}\n  Examples: <list examples>"
                for f in missing_fields
            ]
        
        if not questions:
            return "You have provided all necessary context. How can I help?"
        
        prompt = "To help you better, I need a bit more information:\n\n"
        for i, q in enumerate(questions, 1):
            prompt += f"{i}. {q}\n"
        
        return prompt


class ResponseFormatter:
    """Formats responses in a plant-appropriate, professional manner."""
    
    @staticmethod
    def format_explain_response(
        explanation: Dict[str, Any],
        evidence_summary: Dict[str, Any],
        confidence: float
    ) -> str:
        """
        Format an explanation response for presentation.
        
        Args:
            explanation: Explanation content
            evidence_summary: Summary of evidence used
            confidence: Confidence level (0-1)
        
        Returns:
            Formatted response text
        """
        
        confidence_text = {
            (0.0, 0.3): "Low confidence",
            (0.3, 0.6): "Medium confidence",
            (0.6, 0.8): "High confidence",
            (0.8, 1.0): "Very high confidence"
        }
        
        conf_label = next(
            label for (min_c, max_c), label in confidence_text.items()
            if min_c <= confidence <= max_c
        )
        
        response = f"""
## Analysis Results

**What Happened:**
{explanation.get('what_happened', 'N/A')}

**Asset(s) Affected:**
{', '.join(explanation.get('what', []))}

**Time Window:**
{explanation.get('when', {}).get('start', 'N/A')} to {explanation.get('when', {}).get('end', 'N/A')}

**Root Causes (Ranked):**
"""
        for i, cause in enumerate(explanation.get('likely_causes', []), 1):
            response += f"{i}. {cause}\n"
        
        response += f"""
**Evidence Used:**
- {explanation.get('evidence_summary', {}).get('description', 'N/A')}

**Confidence:** {conf_label} ({confidence:.0%})

**Assumptions:**
"""
        for assumption in explanation.get('assumptions', []):
            response += f"- {assumption}\n"
        
        return response
    
    @staticmethod
    def format_recommend_response(
        recommendation: Dict[str, Any],
        confidence: float
    ) -> str:
        """
        Format a recommendation response.
        
        Args:
            recommendation: Recommendation content
            confidence: Confidence level
        
        Returns:
            Formatted response text
        """
        
        response = f"""
## Recommendations

**Goal:** {recommendation.get('goal', 'N/A')}

**Top Recommendations:**
"""
        
        for i, option in enumerate(recommendation.get('options', []), 1):
            response += f"""
{i}. {option.get('title', 'Option ' + str(i))}
   - Impact: {option.get('expected_impact', 'N/A')}
   - Constraints: {', '.join(option.get('constraints_acknowledged', []))}
   - Risk: {option.get('risk_level', 'Medium')}
"""
        
        response += f"""
**Validation Checklist:**
"""
        for check in recommendation.get('validation_checklist', []):
            response += f"- [ ] {check}\n"
        
        response += f"\n**Confidence:** {confidence:.0%}\n"
        
        return response
    
    @staticmethod
    def format_draft_logic_response(
        template: Dict[str, Any]
    ) -> str:
        """
        Format a draft logic template response.
        
        Args:
            template: Draft logic template
        
        Returns:
            Formatted response text
        """
        
        response = f"""
## Draft Logic Template

**Target Machine(s):**
{', '.join(template.get('target_machines', []))}

**Sensor Triggers:**
"""
        for trigger in template.get('sensor_triggers', []):
            response += f"- {trigger.get('sensor_id')}: {trigger.get('condition')} {trigger.get('threshold')}\n"
        
        response += """
**Actuator Actions:**
"""
        for action in template.get('actuator_actions', []):
            response += f"- {action.get('actuator_id')}: {action.get('action')}\n"
        
        response += """
**Safety Interlocks:**
"""
        for interlock in template.get('safety_interlocks', []):
            response += f"- {interlock}\n"
        
        response += f"""
**Timing Rules:**
{template.get('timing_rules', {})}

**Rollback Conditions:**
"""
        for condition in template.get('rollback_conditions', []):
            response += f"- {condition}\n"
        
        response += f"""
**Simulation Pre-check Required:** {'Yes' if template.get('simulation_precheck_required') else 'No'}
**Approval Required:** {'Yes' if template.get('approval_required') else 'No'}

⚠️ This template requires simulation validation and human review before deployment.
"""
        
        return response


class AgenticStoryGame:
    """
    The main conversation UX manager.
    Handles clarification, context persistence, and professional presentation.
    """
    
    def __init__(self, bucket_store, strategy: ClarificationStrategy = ClarificationStrategy.MINIMAL):
        self.bucket_store = bucket_store
        self.strategy = strategy
        self.clarifier = ClarificationEngine()
        self.formatter = ResponseFormatter()
    
    async def handle_user_message(
        self,
        job_id: str,
        user_input: str,
        context: ConversationContext
    ) -> Dict[str, Any]:
        """
        Handle a user message with clarification and context management.
        
        Args:
            job_id: Job ID
            user_input: User's natural language input
            context: Conversation context from previous turns
        
        Returns:
            Response dict with message, clarifications, next_action
        """
        
        # Extract entities from user input
        entities = self.clarifier.extract_entities(user_input)
        
        # Infer request type
        request_type = self.clarifier.infer_request_type(user_input)
        
        # Build scope from available context
        scope_fields = self._build_scope(entities, context)
        missing_fields = [f for f, v in scope_fields.items() if not v]
        
        if missing_fields:
            # Ask for clarifications
            clarification_prompt = self.clarifier.generate_clarification_prompt(
                missing_fields,
                self.strategy
            )
            
            return {
                "action": "clarification_needed",
                "message": clarification_prompt,
                "pending_input": user_input,
                "missing_fields": missing_fields,
                "request_type": request_type
            }
        
        # All context available - proceed to workflow
        return {
            "action": "proceed_to_workflow",
            "user_input": user_input,
            "request_type": request_type,
            "scope_fields": scope_fields,
            "entities": entities
        }
    
    def _build_scope(
        self,
        entities: Dict[str, Any],
        context: ConversationContext
    ) -> Dict[str, Any]:
        """
        Build scope from extracted entities and conversation context.
        
        Uses context from previous turns, infers missing fields.
        """
        scope = {
            "plant_id": None,
            "line_id": None,
            "machine_ids": entities.get("machines") or context.last_machine_id,
            "time_window": self._parse_time_reference(entities.get("time_references")) or context.last_time_window,
            "request_type": None
        }
        
        # Use last known values for missing fields
        if not scope["plant_id"]:
            scope["plant_id"] = context.last_plant_id
        if not scope["line_id"]:
            scope["line_id"] = context.last_line_id
        
        return scope
    
    def _parse_time_reference(self, time_refs: List[str]) -> Optional[Dict[str, str]]:
        """
        Parse time references into a structured time window.
        
        Args:
            time_refs: List of time reference keywords
        
        Returns:
            Dict with "start" and "end" ISO timestamps, or None
        """
        if not time_refs:
            return None
        
        # Simple parsing (in production, use more sophisticated temporal parsing)
        from datetime import datetime, timedelta
        
        end_time = datetime.utcnow()
        start_time = end_time
        
        for ref in time_refs:
            if "hour" in ref:
                start_time = end_time - timedelta(hours=1)
            elif "day" in ref or "today" in ref:
                start_time = end_time - timedelta(days=1)
            elif "week" in ref:
                start_time = end_time - timedelta(weeks=1)
        
        return {
            "start": start_time.isoformat(),
            "end": end_time.isoformat()
        }
    
    async def format_final_response(
        self,
        job_result: Dict[str, Any],
        request_type: str
    ) -> str:
        """
        Format the final response based on request type.
        
        Args:
            job_result: Result from completed workflow
            request_type: Type of request (explain/recommend/draft_logic)
        
        Returns:
            Formatted response text
        """
        
        if request_type == "explain":
            return self.formatter.format_explain_response(
                job_result.get("explanation", {}),
                job_result.get("evidence_summary", {}),
                job_result.get("confidence", 0.5)
            )
        elif request_type == "recommend":
            return self.formatter.format_recommend_response(
                job_result.get("recommendation", {}),
                job_result.get("confidence", 0.5)
            )
        elif request_type == "draft_logic":
            return self.formatter.format_draft_logic_response(
                job_result.get("logic_template", {})
            )
        else:
            return "Unable to format response for request type: " + request_type
