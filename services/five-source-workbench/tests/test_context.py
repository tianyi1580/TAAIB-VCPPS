import pytest
from pydantic import ValidationError

from taaib_workbench.core.context import validate_context_spine
from taaib_workbench.domain.models import ContextSpine


def test_selected_vcpps_context_is_required():
    with pytest.raises(ValidationError):
        ContextSpine(tenant_id="tenant-a", vcpps_id="")


def test_context_spine_preserves_tenant_and_vcpps():
    context = ContextSpine(tenant_id="tenant-a", plant_id="plant-1", vcpps_id="line-a")
    assert validate_context_spine(context).tenant_id == "tenant-a"
    assert context.vcpps_id == "line-a"
