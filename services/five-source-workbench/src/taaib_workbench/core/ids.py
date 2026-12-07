from uuid import uuid4


def new_correlation_id() -> str:
    return f"corr-{uuid4()}"


def new_request_id() -> str:
    return f"req-{uuid4()}"


def new_trace_id() -> str:
    return f"trace-{uuid4()}"


def new_evidence_id() -> str:
    return f"ev-{uuid4()}"
