from __future__ import annotations

from taaib_workbench.domain.models import ContextSpine


class ContextError(ValueError):
    pass


def validate_context_spine(context: ContextSpine) -> ContextSpine:
    """Mechanical context validation; does not make source-selection decisions."""
    if not context.tenant_id:
        raise ContextError("tenant_id is required")
    if not context.vcpps_id:
        raise ContextError("vcpps_id is required")
    return context
