"""Bounded health checks for disposable CI services; no deployment configuration."""
import os
import time
from urllib.request import urlopen
from pymongo import MongoClient

mongo = MongoClient(os.environ["MONGO_URI"], serverSelectionTimeoutMS=1000)
deadline = time.monotonic() + 180
while True:
    try:
        mongo.admin.command("ping")
        for base, path in [(os.environ["QDRANT_URL"], "/readyz"),
                           (os.environ["EMBEDDINGS_URL"], "/health")]:
            with urlopen(base.rstrip("/") + path, timeout=2) as response:
                assert response.status == 200
        break
    except Exception:
        if time.monotonic() >= deadline:
            raise RuntimeError("Disposable RAG services did not become healthy within 180 seconds") from None
        time.sleep(2)
mongo.close()
print("MongoDB, Qdrant and the actual embeddings model are healthy.")
