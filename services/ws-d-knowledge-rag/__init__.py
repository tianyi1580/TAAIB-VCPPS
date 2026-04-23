"""
RAG (Retrieval-Augmented Generation) Pipeline Service

This service implements the 7-module RAG architecture:
1. Buckets - Session evidence store
2. Director - Workflow controller
3. Booster - Context packager
4. Helpers - Retrieval tools
5. Helpers_Utils - Safety + normalization
6. Enforcement - Gatekeeper
7. StoryGame - Operator-friendly interaction
"""

__version__ = "2.0.0"
__author__ = "TAAIB Intelligence Layer"

from .buckets import Buckets
from .director import Director
from .booster import Booster
from .helpers import Helpers
from .helpers_utils import HelpersUtils
from .enforcement import Enforcement
from .storygame import StoryGame
from .rag_orchestrator import RAGOrchestrator

__all__ = [
    "Buckets",
    "Director",
    "Booster",
    "Helpers",
    "HelpersUtils",
    "Enforcement",
    "StoryGame",
    "RAGOrchestrator",
]
