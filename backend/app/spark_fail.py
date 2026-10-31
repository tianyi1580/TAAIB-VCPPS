"""Spark materialize failure classification (CP04 resource tagging)."""

from __future__ import annotations


def spark_fail_status(cleaned: str) -> str:
    """Tag Java heap OOM separately from generic Spark materialization failures."""
    text = str(cleaned or "")
    lower = text.lower()
    if "java.lang.outofmemoryerror" in lower or "java heap space" in lower or "out of memory" in lower:
        return f"spark_resource_exhausted:java_heap:{text}"
    return f"spark_materialization_failed:{text}"
