"""MongoDB utility for modeling session persistence.

Reads MONGO_URI from environment.
Uses dedicated collection: modeling_sessions.
"""

from __future__ import annotations

import os
from typing import Optional

from pymongo import MongoClient

_client: Optional[MongoClient] = None


def getMongoClient() -> MongoClient:
    global _client
    if _client is not None:
        return _client

    mongo_uri = os.getenv("MONGO_URI")
    if not mongo_uri:
        raise RuntimeError("MONGO_URI is not configured")

    _client = MongoClient(mongo_uri, serverSelectionTimeoutMS=1500)
    # Force early connectivity check so fallback can be triggered immediately.
    _client.admin.command("ping")
    return _client


def getSessionsCollection():
    client = getMongoClient()
    db_name = os.getenv("MONGO_DB", "taaib")
    db = client[db_name]
    collection = db["modeling_sessions"]
    collection.create_index([("tenant", 1), ("vcpps", 1), ("createdAt", -1)])
    collection.create_index("runId", unique=True)
    return collection
