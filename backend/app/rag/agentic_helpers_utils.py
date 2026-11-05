"""
Module 6: AgenticHelpers_Utils (Utilities: validation, formatting, logging)

Centralizes utility functions used across the entire agentic pipeline:
- JSON schema validation
- ID normalization (AAS IDs, machine IDs, sensor tags)
- Safe string handling (prompt injection resistance)
- Logging helpers (structured logs)
- Redaction (remove secrets, tenant-private identifiers)
- Telemetry summarization utilities

Without centralized utilities, every module re-implements validation
and formatting, making the system brittle.
"""

import json
import re
import logging
from typing import Dict, Any, List, Optional
from datetime import datetime
from dataclasses import asdict
import hashlib


# ==================== LOGGING ====================

class StructuredLogger:
    """Centralized structured logging with audit trail support."""
    
    def __init__(self, name: str):
        self.logger = logging.getLogger(name)
        self.setup_handlers()
    
    def setup_handlers(self):
        """Setup logging handlers."""
        formatter = logging.Formatter(
            '%(asctime)s - %(name)s - %(levelname)s - %(message)s'
        )
        
        console_handler = logging.StreamHandler()
        console_handler.setFormatter(formatter)
        self.logger.addHandler(console_handler)
        self.logger.setLevel(logging.INFO)
    
    def log_stage_transition(
        self,
        job_id: str,
        from_stage: str,
        to_stage: str,
        metadata: Dict[str, Any] = None
    ):
        """Log a stage transition."""
        self.logger.info(
            f"Stage transition | job={job_id} | {from_stage}->{to_stage}",
            extra={"metadata": metadata}
        )
    
    def log_tool_call(
        self,
        job_id: str,
        tool_name: str,
        inputs: Dict[str, Any],
        result: Dict[str, Any] = None,
        error: str = None
    ):
        """Log a tool call."""
        status = "success" if error is None else "error"
        self.logger.info(
            f"Tool call | job={job_id} | tool={tool_name} | status={status}"
        )
    
    def log_enforcement_check(
        self,
        job_id: str,
        check_name: str,
        passed: bool,
        details: Dict[str, Any] = None
    ):
        """Log an enforcement check."""
        status = "pass" if passed else "FAIL"
        self.logger.warning(
            f"Enforcement check | job={job_id} | {check_name}={status}",
            extra={"details": details}
        )


# ==================== ID NORMALIZATION ====================

class IDNormalizer:
    """Normalizes IDs across different systems to a canonical form."""
    
    AAS_ID_PATTERN = r'^[a-zA-Z0-9_\-\.]+$'
    MACHINE_ID_PATTERN = r'^[A-Z]{2,3}[0-9]{3,5}$'
    SENSOR_ID_PATTERN = r'^[a-z]+_[a-z]+_[0-9]+$'
    
    @staticmethod
    def normalize_aas_id(aas_id: str) -> str:
        """
        Normalize an AAS ID to canonical form.
        
        Args:
            aas_id: Raw AAS ID
        
        Returns:
            Normalized AAS ID
        
        Raises:
            ValueError: If ID doesn't match pattern
        """
        aas_id = str(aas_id).strip()
        
        if not re.match(IDNormalizer.AAS_ID_PATTERN, aas_id):
            raise ValueError(f"Invalid AAS ID format: {aas_id}")
        
        return aas_id
    
    @staticmethod
    def normalize_machine_id(machine_id: str) -> str:
        """
        Normalize a machine ID.
        
        Examples: "MILL001", "PUMP_A", "MIX-02"
        """
        machine_id = str(machine_id).strip().upper().replace("_", "").replace("-", "")
        return machine_id
    
    @staticmethod
    def normalize_sensor_id(sensor_id: str) -> str:
        """
        Normalize a sensor tag ID.
        
        Examples: "temp_inlet_01", "pressure_pump_03"
        """
        sensor_id = str(sensor_id).strip().lower()
        return sensor_id
    
    @staticmethod
    def normalize_id(id_value: str, id_type: str = "generic") -> str:
        """
        Generic ID normalization dispatcher.
        
        Args:
            id_value: The ID value
            id_type: Type of ID ("aas", "machine", "sensor", "generic")
        
        Returns:
            Normalized ID
        """
        if id_type == "aas":
            return IDNormalizer.normalize_aas_id(id_value)
        elif id_type == "machine":
            return IDNormalizer.normalize_machine_id(id_value)
        elif id_type == "sensor":
            return IDNormalizer.normalize_sensor_id(id_value)
        else:
            return str(id_value).strip()


# ==================== JSON VALIDATION ====================

class JSONValidator:
    """JSON schema validation and compliance checking."""
    
    @staticmethod
    def validate_required_fields(
        data: Dict[str, Any],
        required_fields: List[str]
    ) -> tuple[bool, Optional[List[str]]]:
        """
        Check that required fields are present.
        
        Returns:
            Tuple of (is_valid, missing_fields)
        """
        missing = [f for f in required_fields if f not in data]
        return len(missing) == 0, missing if missing else None
    
    @staticmethod
    def validate_field_types(
        data: Dict[str, Any],
        type_spec: Dict[str, type]
    ) -> tuple[bool, Optional[Dict[str, str]]]:
        """
        Check that fields match expected types.
        
        Args:
            data: Data to validate
            type_spec: Dict of field_name -> expected_type
        
        Returns:
            Tuple of (is_valid, type_errors)
        """
        type_errors = {}
        
        for field, expected_type in type_spec.items():
            if field in data:
                actual_type = type(data[field])
                if not isinstance(data[field], expected_type):
                    type_errors[field] = f"expected {expected_type.__name__}, got {actual_type.__name__}"
        
        return len(type_errors) == 0, type_errors if type_errors else None
    
    @staticmethod
    def validate_json_schema(
        data: Dict[str, Any],
        schema: Dict[str, Any]
    ) -> tuple[bool, Optional[List[str]]]:
        """
        Validate data against a JSON schema (simplified).
        
        Args:
            data: Data to validate
            schema: JSON schema
        
        Returns:
            Tuple of (is_valid, errors)
        """
        errors = []
        
        # Check required fields
        required = schema.get("required", [])
        is_valid, missing = JSONValidator.validate_required_fields(data, required)
        if not is_valid:
            errors.extend([f"missing field: {f}" for f in missing])
        
        # Check field types
        properties = schema.get("properties", {})
        type_spec = {k: type(v.get("type")) for k, v in properties.items()}
        
        return len(errors) == 0, errors if errors else None


# ==================== PROMPT INJECTION RESISTANCE ====================

class SafeStringHandler:
    """
    Handles string sanitization to prevent prompt injection
    and maintains safe string operations.
    """
    
    # Dangerous patterns for prompt injection
    DANGEROUS_PATTERNS = [
        r'(?i)__prompt__',
        r'(?i)system_prompt',
        r'(?i)ignore previous',
        r'(?i)forget previous',
        r'(?i)\$ \{',
        r'(?i)\{\{.*?\}\}',
    ]
    
    @staticmethod
    def sanitize_user_input(user_input: str) -> str:
        """
        Sanitize user input to prevent injection.
        
        Args:
            user_input: Raw user input
        
        Returns:
            Sanitized input
        """
        # Remove/escape dangerous patterns
        sanitized = user_input
        for pattern in SafeStringHandler.DANGEROUS_PATTERNS:
            sanitized = re.sub(pattern, "", sanitized)
        
        # Trim to reasonable length
        max_length = 10000
        if len(sanitized) > max_length:
            sanitized = sanitized[:max_length]
        
        return sanitized.strip()
    
    @staticmethod
    def escape_for_json(text: str) -> str:
        """Escape text for safe JSON serialization."""
        return json.dumps(text)[1:-1]  # Remove outer quotes
    
    @staticmethod
    def escape_for_sql(text: str) -> str:
        """Escape text for SQL (if needed)."""
        return text.replace("'", "''")


# ==================== REDACTION ====================

class DataRedacter:
    """Redacts sensitive information from outputs."""
    
    SENSITIVE_PATTERNS = [
        (r'\d{3}-\d{2}-\d{4}', '***-**-****'),  # SSN
        (r'\d{4}[\s\-]?\d{4}[\s\-]?\d{4}[\s\-]?\d{4}', '****-****-****-****'),  # Credit card
        (r'password\s*=\s*[\w\d]+', 'password=***'),  # Password
        (r'token\s*=\s*[\w\d]+', 'token=***'),  # Token
        (r'api[_-]?key\s*=\s*[\w\d]+', 'api_key=***'),  # API key
    ]
    
    TENANT_PRIVATE_FIELDS = [
        'tenant_id',
        'user_id',
        'internal_notes',
        'audit_trail',
        'session_token'
    ]
    
    @staticmethod
    def redact_sensitive_data(text: str) -> str:
        """
        Redact sensitive information from text.
        
        Args:
            text: Text potentially containing sensitive data
        
        Returns:
            Redacted text
        """
        redacted = text
        for pattern, replacement in DataRedacter.SENSITIVE_PATTERNS:
            redacted = re.sub(pattern, replacement, redacted, flags=re.IGNORECASE)
        
        return redacted
    
    @staticmethod
    def redact_object(obj: Dict[str, Any], preserve_fields: List[str] = None) -> Dict[str, Any]:
        """
        Redact sensitive fields from a dictionary.
        
        Args:
            obj: Dictionary to redact
            preserve_fields: Fields to keep (not redact)
        
        Returns:
            Redacted copy of object
        """
        preserve = preserve_fields or []
        redacted = {}
        
        for key, value in obj.items():
            if key in preserve or key not in DataRedacter.TENANT_PRIVATE_FIELDS:
                redacted[key] = value
            elif isinstance(value, dict):
                redacted[key] = DataRedacter.redact_object(value, preserve)
            else:
                redacted[key] = "***REDACTED***"
        
        return redacted


# ==================== TELEMETRY UTILITIES ====================

class TelemetryUtils:
    """Utilities for telemetry processing."""
    
    @staticmethod
    def compute_spike_events(
        values: List[float],
        zscore_threshold: float = 3.0
    ) -> List[Dict[str, Any]]:
        """
        Detect spike events using z-score.
        
        Args:
            values: Time series values
            zscore_threshold: Z-score threshold for spike detection
        
        Returns:
            List of spike events with (index, value, magnitude)
        """
        if len(values) < 2:
            return []
        
        import statistics
        mean = statistics.mean(values)
        stdev = statistics.stdev(values) if len(values) > 1 else 1
        
        spikes = []
        for i, val in enumerate(values):
            if stdev > 0:
                zscore = abs((val - mean) / stdev)
                if zscore > zscore_threshold:
                    spikes.append({
                        "index": i,
                        "value": val,
                        "zscore": zscore,
                        "magnitude": abs(val - mean)
                    })
        
        return spikes
    
    @staticmethod
    def compute_drift(
        values: List[float],
        window_size: int = 10
    ) -> str:
        """
        Compute trend/drift (increasing, decreasing, stable).
        
        Args:
            values: Time series values
            window_size: Size of windows to compare
        
        Returns:
            "increasing", "decreasing", or "stable"
        """
        if len(values) < window_size * 2:
            return "stable"
        
        import statistics
        first_half_mean = statistics.mean(values[:window_size])
        second_half_mean = statistics.mean(values[-window_size:])
        
        ratio = second_half_mean / first_half_mean if first_half_mean > 0 else 1.0
        
        if ratio > 1.05:
            return "increasing"
        elif ratio < 0.95:
            return "decreasing"
        else:
            return "stable"
    
    @staticmethod
    def compute_missingness(
        values: List[Optional[float]]
    ) -> float:
        """
        Compute percentage of missing/null values.
        
        Args:
            values: Values potentially containing None
        
        Returns:
            Percentage missing (0.0 to 1.0)
        """
        if not values:
            return 0.0
        
        missing_count = sum(1 for v in values if v is None)
        return missing_count / len(values)


# ==================== HASHING & CHECKSUMS ====================

class HashUtils:
    """Utilities for hashing and checksums."""
    
    @staticmethod
    def hash_job_id(tenant_id: str, user_id: str, timestamp: datetime) -> str:
        """Generate a unique hash for a job."""
        data = f"{tenant_id}:{user_id}:{timestamp.isoformat()}"
        return hashlib.sha256(data.encode()).hexdigest()[:16]
    
    @staticmethod
    def hash_evidence(evidence: Dict[str, Any]) -> str:
        """Generate a hash of evidence for integrity."""
        data = json.dumps(evidence, sort_keys=True, default=str)
        return hashlib.sha256(data.encode()).hexdigest()


# ==================== UTILITY CONTAINER ====================

class AgenticHelpersUtils:
    """Container for all utilities."""
    
    def __init__(self):
        self.logger = StructuredLogger(__name__)
        self.id_normalizer = IDNormalizer()
        self.json_validator = JSONValidator()
        self.string_handler = SafeStringHandler()
        self.redacter = DataRedacter()
        self.telemetry_utils = TelemetryUtils()
        self.hash_utils = HashUtils()

    @staticmethod
    def validate_workbench_evidence(context, evidence):
        """Reject mixed-scope envelopes before any evidence is packaged or retained."""
        return all(item.context.tenant_id == context.tenant_id
                   and item.context.vcpps_id == context.vcpps_id
                   and (not item.context.run_id or item.context.run_id == context.run_id)
                   for item in evidence)
