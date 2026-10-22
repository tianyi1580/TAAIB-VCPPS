from enum import Enum


class SourceCode(str, Enum):
    AAS = "A"
    TELEMETRY = "T"
    DESCRIPTIVE_AI = "D"
    RAG_DOCUMENTS = "R"
    ERP = "E"


class SourceLifecycleState(str, Enum):
    UNKNOWN = "unknown"
    READY = "ready"
    SELECTED = "selected"
    INVOKED = "invoked"
    RETURNED = "returned"
    USED = "used"
    SKIPPED = "skipped"
    BLOCKED = "blocked"
    UNAVAILABLE = "unavailable"
    NO_DATA = "no_data"
    PARTIAL = "partial"


class EligibilityState(str, Enum):
    ELIGIBLE = "eligible"
    INELIGIBLE = "ineligible"
    UNKNOWN = "unknown"


class PolicyResultState(str, Enum):
    ALLOWED = "allowed"
    REDACTED = "redacted"
    BLOCKED = "blocked"
    NOT_EVALUATED = "not_evaluated"


class FreshnessClass(str, Enum):
    LIVE = "live"
    NEAR_REAL_TIME = "near_real_time"
    INDEXED = "indexed"
    CACHED = "cached"
    STATIC = "static"
    UNKNOWN = "unknown"


class EvidenceSufficiency(str, Enum):
    SUFFICIENT = "sufficient"
    PARTIAL = "partial"
    INSUFFICIENT = "insufficient"
    UNKNOWN = "unknown"
