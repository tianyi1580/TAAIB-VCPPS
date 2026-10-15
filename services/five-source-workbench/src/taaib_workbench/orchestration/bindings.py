from __future__ import annotations

import importlib
from dataclasses import dataclass
from typing import Any, Callable


class BindingError(RuntimeError):
    pass


def import_callable(spec: str) -> Callable[..., Any]:
    """Resolve `package.module:function` without coupling seed code to deployed module names."""
    if ":" not in spec:
        raise BindingError(f"Expected module:function binding, got: {spec!r}")
    module_name, attr = spec.split(":", 1)
    module = importlib.import_module(module_name)
    target = getattr(module, attr, None)
    if target is None or not callable(target):
        raise BindingError(f"Binding target is not callable: {spec}")
    return target


@dataclass
class ExistingModuleBindings:
    """Configuration object Team 6347 can populate after the current-state audit."""

    director_plan: str = ""
    buckets_retain: str = ""
    booster_build_packet: str = ""
    enforcement_evaluate: str = ""
    answer_compose: str = ""
