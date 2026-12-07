"""BSON dates and retention bounds, without provisioning a database."""
from datetime import datetime, timedelta, timezone
from unittest.mock import Mock

try:
    from bson import BSON
except ImportError:  # pragma: no cover - optional [mongo] dependency
    BSON = None
import pytest
from taaib_workbench.domain.models import ContextSpine, ReplayRecord, SourcePlan
from taaib_workbench.storage.mongo import MongoAuditStore


def record(created):
    return ReplayRecord(
        correlation_id="corr-1",
        request_id="req-1",
        created_at=created,
        question="manual",
        context=ContextSpine(tenant_id="tenant-a", vcpps_id="line-01"),
        availability=[],
        plan=SourcePlan(intent_class="manual_lookup", decisions=[]),
    )


def test_replay_preserves_bson_creation_date_on_upsert():
    store = object.__new__(MongoAuditStore)
    store._collection = Mock()
    created = datetime(2026, 11, 1, tzinfo=timezone.utc)
    store._save_sync(record(created))
    query, update = store._collection.update_one.call_args.args
    assert query["context.tenant_id"] == "tenant-a" and query["context.vcpps_id"] == "line-01"
    assert "created_at" not in update["$set"]
    assert isinstance(update["$setOnInsert"]["created_at"], datetime)
    assert update["$setOnInsert"]["created_at"] == created
    if BSON is not None:
        encoded = BSON.encode(update)
        assert BSON(encoded).decode()["$setOnInsert"]["created_at"].replace(tzinfo=timezone.utc) == created
    assert store._collection.update_one.call_args.kwargs["upsert"] is True
    # Later saves never put creation time in $set, so Mongo preserves original expiry.
    store._save_sync(record(created + timedelta(days=1)))
    assert "created_at" not in store._collection.update_one.call_args.args[1]["$set"]


def test_reads_enforce_retention_before_background_ttl_deletion():
    store = object.__new__(MongoAuditStore)
    store._collection = Mock(find_one=Mock(return_value=None))
    assert store._get_sync("corr-1") is None
    cutoff = store._collection.find_one.call_args.args[0]["created_at"]["$gt"]
    assert abs((datetime.now(timezone.utc) - cutoff).total_seconds() - 7776000) < 2


def test_runtime_plant_database_is_rejected_before_connection():
    with pytest.raises(ValueError, match="outside vcpps"):
        MongoAuditStore("mongodb://synthetic.invalid", "VCPPS")
