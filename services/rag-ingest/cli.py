"""
rag-ingest command line.

Sync fixture or live documents, inspect status and manage document reviews.

Exit codes: 0 OK, 1 at least one document failed, 2 configuration or service error,
3 the source belongs to another tenant or vCPPS.
"""

from __future__ import annotations

import argparse
import json
import os
import sys
from pathlib import Path
from typing import Any, Dict, List, Optional

from config import ConfigError, Settings
from embed_client import EmbeddingsClient, EmbeddingsError
from indexer import QdrantError, QdrantIndexer
from parser_odl import OdlParser
from pipeline import sync
from registry import MemoryStore, MongoStore
from source_fixture import ScopeError, load_fixture
from source_live import load_live
from registry import utc_now
from tokens import ApproxTokenCounter

EXIT_CONFIG = 2
EXIT_SCOPE = 3

_TABLE_COLUMNS = (  # (field, label, width)
    ("doc_id", "doc", 8), ("status", "status", 11), ("approval_status", "approval", 8), ("id_short", "slot", 16),
    ("filename", "file", 32), ("page_count", "pages", 5), ("chunk_count", "chunks", 6), ("failure_code", "failure", 14),
)


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(prog="rag-ingest", description="Ingest vCPPS documents into the RAG Documents source.")
    commands = parser.add_subparsers(dest="command", required=True)

    sync_cmd = commands.add_parser("sync", help="register, parse, chunk, embed and index new or changed documents")
    sync_cmd.add_argument("--tenant", required=True)
    sync_cmd.add_argument("--vcpps", required=True)
    sync_cmd.add_argument("--source", type=Path, help="fixture folder with the PDFs and manifest.json")
    sync_cmd.add_argument("--approve", action="store_true", help="approve the documents indexed in this run")
    sync_cmd.add_argument("--by", help="email of the approving tenant admin; required with --approve")
    sync_cmd.add_argument("--dry-run", action="store_true", help="report what would change and write nothing")
    sync_cmd.add_argument("--approx-tokens", action="store_true",
                          help="with --dry-run, estimate tokens offline instead of calling the embeddings service")
    sync_cmd.add_argument("--offline", action="store_true",
                          help="with --dry-run, skip MongoDB and treat the registry as empty")

    status_cmd = commands.add_parser("status", help="print the document registry of one vCPPS")
    status_cmd.add_argument("--vcpps", required=True)
    status_cmd.add_argument("--tenant")
    for name in ("approve", "retire"):
        command = commands.add_parser(name)
        command.add_argument("--doc", required=True)
        command.add_argument("--by", required=True)
        if name == "approve":
            command.add_argument("--reject", action="store_true")
    return parser


def main(argv: Optional[List[str]] = None) -> int:
    args = build_parser().parse_args(argv)
    try:
        settings = Settings.from_env()
        if args.command == "sync":
            return _sync(args, settings)
        if args.command == "status":
            return _status(args, settings)
        return _review(args, settings)
    except ScopeError as exc:
        print(f"error: {exc}", file=sys.stderr)
        return EXIT_SCOPE
    except (ConfigError, EmbeddingsError, QdrantError) as exc:
        print(f"error: {exc}", file=sys.stderr)
        return EXIT_CONFIG


def _sync(args: argparse.Namespace, settings: Settings) -> int:
    if args.approve and not args.by:
        raise ConfigError("--approve needs --by <email>")
    if (args.approx_tokens or args.offline) and not args.dry_run:
        raise ConfigError("--approx-tokens and --offline are only allowed with --dry-run")
    sources = (load_fixture(args.source, args.tenant, args.vcpps) if args.source is not None
               else load_live(args.tenant, args.vcpps, settings.max_file_mb * 1024 * 1024))
    store = MemoryStore() if args.offline else _mongo(settings)
    embedder = EmbeddingsClient(settings.embeddings_url, settings.embedding_dim)
    indexer = QdrantIndexer(settings.qdrant_url, settings.qdrant_collection, settings.embedding_dim)
    if not args.dry_run:
        embedder.health()
        indexer.ensure_collection()

    result = sync(
        sources,
        tenant_id=args.tenant,
        vcpps_id=args.vcpps,
        store=store,
        parser=OdlParser(settings.max_pages, ocr_url=settings.ocr_url, ocr_timeout_ms=settings.ocr_timeout_ms),
        counter=ApproxTokenCounter() if args.approx_tokens else embedder,
        embedder=embedder,
        indexer=indexer,
        max_file_bytes=settings.max_file_mb * 1024 * 1024,
        started_by=args.by or os.getenv("USER") or "rag-ingest",
        approve_by=args.by if args.approve else None,
        dry_run=args.dry_run,
    )
    print(("DRY RUN, nothing was written. " if args.dry_run else "") + f"job {result.job_id}")
    print(json.dumps(result.counts))
    _print_table(result.documents)
    return result.exit_code


def _review(args, settings):
    store = _mongo(settings)
    index = QdrantIndexer(settings.qdrant_url, settings.qdrant_collection, settings.embedding_dim)
    doc = store.get_document(args.doc)
    if not args.by.strip() or not doc:
        raise ConfigError("an existing document and reviewer are required")
    now = utc_now()
    if args.command == "retire":
        if doc["status"] == "superseded":
            raise ConfigError("document is already superseded")
        store.update_document(args.doc, {"status": "retired", "retired_by": args.by, "updated_at": now})
        store.update_cards(args.doc, {"status": "retired"})
        index.delete_doc(args.doc)
    else:
        if doc["status"] != "indexed":
            raise ConfigError("only indexed documents can be reviewed")
        approval = "rejected" if args.reject else "approved"
        fields = {"approval_status": approval, "approved_by": args.by, "approved_at": now, "updated_at": now}
        if args.reject:
            store.update_document(args.doc, fields)
        store.update_cards(args.doc, {"approval_status": approval})
        index.set_approval(args.doc, approval)
        if not args.reject:
            store.update_document(args.doc, fields)
    print(f"{args.command} completed for {args.doc}")
    return 0


def _status(args: argparse.Namespace, settings: Settings) -> int:
    store = _mongo(settings)
    rows = []
    for document in store.documents_for_vcpps(args.vcpps, args.tenant):
        row = dict(document, doc_id=document["_id"])
        row["failure_code"] = (document.get("failure") or {}).get("code")
        rows.append(row)
    _print_table(rows)
    return 0


def _mongo(settings: Settings) -> MongoStore:
    try:
        store = MongoStore(settings.mongo_uri, settings.mongo_db_name)
        store.ping()
        # Index/validator provisioning belongs to the reviewed bootstrap account.
    except ImportError as exc:
        raise ConfigError(f"pymongo is not installed: {exc}") from exc
    except Exception as exc:  # pymongo raises PyMongoError subclasses
        raise ConfigError(f"MongoDB is not reachable: {exc}") from exc
    return store


def _print_table(rows: List[Dict[str, Any]]) -> None:
    print("  ".join(label.ljust(width) for _, label, width in _TABLE_COLUMNS).rstrip())
    for row in rows:
        cells = []
        for name, _, width in _TABLE_COLUMNS:
            value = row.get(name)
            text = "-" if value is None else str(value)
            cells.append(text[:width].ljust(width))
        print("  ".join(cells).rstrip())


if __name__ == "__main__":
    sys.exit(main())
