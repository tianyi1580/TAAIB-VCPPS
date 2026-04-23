"""
LLM Integration: Calls external LLM API with enriched context.

Handles communication with the external LLM API (llm-api.tiemac.com)
and structures responses into RAG format for frontend consumption.
"""

import json
import logging
from typing import Any, Dict, Optional

import requests

from ..llm import TOKEN, URL

logger = logging.getLogger(__name__)


def parse_llm_response(response_text: str) -> Dict[str, Any]:
    """
    Parse LLM response and extract structured information.

    Attempts to identify:
    - Main explanation/answer
    - Likely causes (if analyzing a problem)
    - Confidence score (estimated from response quality)

    Args:
        response_text: Raw text response from LLM

    Returns:
        Structured dict with explanation, likely_causes, confidence_score
    """
    if not response_text or not response_text.strip():
        return {
            "explanation": "No response from LLM",
            "likely_causes": [],
            "confidence_score": 0,
        }

    lines = response_text.strip().split("\n")

    causes = []
    explanation_lines = []

    for line in lines:
        lower_line = line.lower()
        # Detect cause indicators
        if any(indicator in lower_line for indicator in ["cause", "reason", "factor", "led to", "resulted in"]):
            # Extract potential cause
            if ":" in line:
                cause_text = line.split(":", 1)[1].strip()
            else:
                cause_text = line.strip()

            if cause_text and len(cause_text) > 10:
                causes.append(cause_text)
        else:
            explanation_lines.append(line)

    explanation = "\n".join(explanation_lines).strip()
    if not explanation:
        explanation = response_text[:500]

    # Estimate confidence based on response length and structure
    confidence_score = min(85, 40 + (len(explanation) // 20) + (len(causes) * 10))

    return {
        "explanation": explanation,
        "likely_causes": causes if causes else ["See explanation above for detailed analysis"],
        "confidence_score": confidence_score,
    }


def call_llm_with_context(
    query: str, system_prompt: str, enriched_context: Dict[str, Any]
) -> Dict[str, Any]:
    """
    Call external LLM API with enriched operational context.

    Args:
        query: User's natural language question
        system_prompt: Comprehensive system prompt with operational data
        enriched_context: Aggregated context data (for logging/reference)

    Returns:
        Structured response dict matching RAGResponse schema
    """
    logger.info("Calling external LLM API with enriched context (sources: %s)", enriched_context.get("sources_queried", []))

    if not TOKEN or not URL:
        logger.error("LLM API credentials not configured (TOKEN=%s, URL=%s)", bool(TOKEN), bool(URL))
        return _fallback_llm_response(query, "LLM API not configured")

    headers = {
        "Authorization": f"Bearer {TOKEN}",
        "Content-Type": "application/json",
    }

    # Build message combining system context and user query
    messages = [
        {
            "role": "system",
            "content": system_prompt,
        },
        {
            "role": "user",
            "content": query,
        },
    ]

    payload = {
        "messages": messages,
    }

    try:
        logger.info("Making request to LLM API: %s", URL)
        response = requests.post(
            URL,
            headers=headers,
            json=payload,
            timeout=30,
            verify=True,
        )
        response.raise_for_status()

        response_data = response.json()
        logger.info("LLM API response received successfully")

        # Extract content from response
        if "choices" in response_data and len(response_data["choices"]) > 0:
            choice = response_data["choices"][0]
            if "message" in choice and "content" in choice["message"]:
                llm_text = choice["message"]["content"]

                parsed = parse_llm_response(llm_text)

                return {
                    "rag_triggered": True,
                    "director": {
                        "rag_needed": True,
                        "strategy": "llm_with_context",
                        "query": query,
                        "scope": enriched_context.get("modeling_context", {}).get("tenant_id", "DEFAULT"),
                    },
                    "telemetry": [
                        {
                            "source": "context_enriched",
                            "bucket": "enriched_context",
                            "measurement": source,
                            "field": "status",
                            "sample_time_utc": "",
                            "value": 1.0,
                            "tags": {"context_source": source},
                        }
                        for source in enriched_context.get("sources_queried", [])
                    ],
                    "mongo_evidence": [],
                    "aas_injected": None,
                    "explanation": parsed["explanation"],
                    "likely_causes": parsed["likely_causes"],
                    "confidence_score": parsed["confidence_score"],
                    "runtime_source": "llm_integration",
                    "runtime_note": f"LLM generated response using {len(enriched_context.get('sources_queried', []))} context sources",
                }

        logger.warning("Unexpected LLM response structure: %s", response_data)
        return _fallback_llm_response(query, "Unexpected LLM response format")

    except requests.exceptions.Timeout:
        logger.error("LLM API request timeout")
        return _fallback_llm_response(query, "LLM API request timeout")

    except requests.exceptions.ConnectionError as e:
        logger.error("LLM API connection error: %s", e)
        return _fallback_llm_response(query, f"LLM API connection error: {e}")

    except requests.exceptions.HTTPError as e:
        logger.error("LLM API HTTP error: %s", e)
        return _fallback_llm_response(query, f"LLM API error: {e.response.status_code}")

    except Exception as e:
        logger.error("Unexpected error calling LLM API: %s", e)
        return _fallback_llm_response(query, str(e))


def _fallback_llm_response(query: str, error_message: str) -> Dict[str, Any]:
    """
    Generate a graceful fallback response when LLM API is unavailable.
    """
    return {
        "rag_triggered": False,
        "director": {
            "rag_needed": True,
            "strategy": "fallback",
            "query": query,
            "scope": "DEFAULT",
        },
        "telemetry": [],
        "mongo_evidence": [],
        "aas_injected": None,
        "explanation": f"LLM service temporarily unavailable: {error_message}. Please try again later.",
        "likely_causes": [],
        "confidence_score": 0,
        "runtime_source": "fallback",
        "runtime_note": error_message,
    }
