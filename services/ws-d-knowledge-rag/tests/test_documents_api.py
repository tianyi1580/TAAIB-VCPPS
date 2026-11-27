"""Offline tests for the document register and the original-file endpoint."""
import copy
import hashlib
import importlib
import importlib.util
import os
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[1]
if "doc03_wsd" not in sys.modules:
    SPEC = importlib.util.spec_from_file_location("doc03_wsd", ROOT / "__init__.py",
                                                submodule_search_locations=[str(ROOT)])
    PACKAGE = importlib.util.module_from_spec(SPEC)
    sys.modules[SPEC.name] = PACKAGE
    SPEC.loader.exec_module(PACKAGE)
PACKAGE = sys.modules["doc03_wsd"]
repo_module = importlib.import_module("doc03_wsd.repository")
QdrantMongoRepository = repo_module.QdrantMongoRepository
Settings = repo_module.Settings
ScopeError = repo_module.ScopeError

SCOPE = {"tenant_id": "tenant-a", "vcpps_id": "line-01"}
PDF = b"%PDF-1.4 synthetic test file\n%%EOF\n"
SHA = hashlib.sha256(PDF).hexdigest()


def matches(row, query):
    return all(row.get(k) in v["$in"] if isinstance(v, dict) else row.get(k) == v for k, v in query.items())


class Collection:
    def __init__(self, rows):
        self.rows = rows

    def find(self, query):
        return [copy.deepcopy(r) for r in self.rows if matches(r, query)]

    def find_one(self, query):
        return next(iter(self.find(query)), None)

    def update_many(self, query, update):
        for row in self.rows:
            if matches(row, query):
                row.update(copy.deepcopy(update["$set"]))

    def update_one(self, query, update):
        for row in self.rows:
            if matches(row, query):
                row.update(copy.deepcopy(update["$set"]))
                return


class Database(dict):
    def command(self, name):
        return {"ok": 1}


def document(doc_id, **overrides):
    row = {"_id": doc_id, **SCOPE, "filename": "manual.pdf", "mime_type": "application/pdf",
           "size_bytes": len(PDF), "content_sha256": SHA, "doc_type": "OperatingManual",
           "basyx_meta": {"doc_title": "Manual", "doc_version": "v2", "uploaded_by": "someone"},
           "status": "indexed", "approval_status": "approved", "page_count": 4, "chunk_count": 9,
           "registered_at": "2026-11-01T00:00:00Z", "indexed_at": "2026-11-01T00:05:00Z",
           "failure": None, "confidentiality": "internal"}
    row.update(overrides)
    return row


def make_repo(rows=None):
    rows = rows if rows is not None else [
        document("doc-1"),
        document("doc-2", filename="pending.pdf", approval_status="pending", registered_at="2026-11-02T00:00:00Z"),
        document("doc-3", filename="broken.pdf", status="failed", failure={"code": "PARSE_FAILED", "detail": "x"},
                 registered_at="2026-11-03T00:00:00Z"),
        document("doc-b", tenant_id="tenant-b"),
        document("doc-l2", vcpps_id="line-02"),
    ]
    db = Database(knowledge_cards=Collection([]), rag_documents=Collection(rows))
    return QdrantMongoRepository(Settings(), db=db, request=lambda *a: {}), db


class RegisterTests(unittest.TestCase):
    def test_lists_every_state_for_the_scope_only_newest_first(self):
        repo, _ = make_repo()
        rows = repo.list_documents(SCOPE)
        self.assertEqual([r["doc_id"] for r in rows], ["doc-3", "doc-2", "doc-1"])
        self.assertEqual([r["searchable"] for r in rows], [False, False, True])
        self.assertEqual(rows[0]["failure_code"], "PARSE_FAILED")
        self.assertEqual(rows[2]["title"], "Manual")
        self.assertEqual([r["ocr"] for r in rows], [False, False, False])
        for row in rows:
            self.assertFalse({"content_sha256", "basyx_meta", "tenant_id", "failure", "confidentiality"} & set(row))

    def test_a_document_read_by_ocr_is_marked(self):
        repo, _ = make_repo([document("doc-ocr", parser={"name": "opendataloader-pdf", "version": "2.5.12", "ocr": True})])
        row = repo.list_documents(SCOPE)[0]
        self.assertTrue(row["ocr"])
        self.assertNotIn("parser", row)

    def test_approver_and_upload_source_are_listed_for_approved_documents_only(self):
        approval = {"approved_by": "admin-7", "approved_by_name": "Ada Admin", "approved_by_role": "Admin",
                    "approved_at": "2026-11-16T09:00:00Z", "approval_source": "platform"}
        repo, _ = make_repo([
            document("doc-ok", source_system="erp", **approval),
            document("doc-old", registered_at="2026-10-01T00:00:00Z"),
            document("doc-wait", approval_status="pending", registered_at="2026-09-01T00:00:00Z", **approval),
        ])
        approved, legacy, pending = repo.list_documents(SCOPE)
        self.assertEqual({key: approved[key] for key in approval}, approval)
        self.assertEqual(approved["source_system"], "erp")
        # Records written before these fields existed: uploaded through the vCPPS, approver unknown.
        self.assertEqual((legacy["source_system"], legacy["approved_by"], legacy["approval_source"]), ("vcpps", None, None))
        # A stale approver on a record that is not approved is not shown.
        self.assertEqual([pending[key] for key in approval], [None] * 5)
        self.assertFalse(pending["searchable"])

    def test_scope_is_required_and_rechecked(self):
        repo, db = make_repo()
        for scope in (None, {}, {"tenant_id": "tenant-a"}, {**SCOPE, "tenant_id": {"$ne": ""}}):
            with self.assertRaises(ScopeError):
                repo.list_documents(scope)
            with self.assertRaises(ScopeError):
                repo.get_document("doc-1", scope)
        with patch.object(repo.documents, "find", return_value=[document("doc-b", tenant_id="tenant-b")]):
            self.assertEqual(repo.list_documents(SCOPE), [])
        with patch.object(repo.documents, "find_one", return_value=document("doc-b", tenant_id="tenant-b")):
            self.assertIsNone(repo.get_document("doc-b", SCOPE))
        self.assertIsNone(repo.get_document("doc-b", SCOPE))
        self.assertIsNone(repo.get_document("doc-l2", SCOPE))
        for bad in (None, "", " ", 7, "x" * 201):
            with self.assertRaises(ScopeError):
                repo.get_document(bad, SCOPE)


class ApiTests(unittest.TestCase):
    def setUp(self):
        from fastapi.testclient import TestClient
        self.app_module = importlib.import_module("doc03_wsd.app")
        self.repo, self.db = make_repo()
        self.previous = self.app_module.orchestrator
        self.app_module.orchestrator = PACKAGE.RAGOrchestrator(repository=self.repo)
        self.client = TestClient(self.app_module.app)
        self.tmp = tempfile.TemporaryDirectory()
        folder = Path(self.tmp.name) / "tenant-a" / "line-01"
        folder.mkdir(parents=True)
        (folder / "manual.pdf").write_bytes(PDF)
        (folder / "pending.pdf").write_bytes(PDF)
        other = Path(self.tmp.name) / "tenant-b" / "line-01"
        other.mkdir(parents=True)
        (other / "manual.pdf").write_bytes(PDF)
        self.env = patch.dict(os.environ, {"RAG_DOCUMENT_FILE_ROOT": self.tmp.name})
        self.env.start()

    def tearDown(self):
        self.env.stop()
        self.tmp.cleanup()
        self.client.close()
        self.app_module.orchestrator = self.previous

    def file(self, doc_id, scope=SCOPE):
        return self.client.post("/rag/documents/file", json={"doc_id": doc_id, "context": scope})

    def test_register_contract(self):
        response = self.client.post("/rag/documents", json={"context": SCOPE})
        self.assertEqual(response.status_code, 200, response.text)
        self.assertEqual(len(response.json()["documents"]), 3)
        self.assertEqual(self.client.post("/rag/documents", json={}).status_code, 400)

    def test_file_is_served_when_indexed_approved_and_hash_matches(self):
        response = self.file("doc-1")
        self.assertEqual(response.status_code, 200, response.text)
        self.assertEqual(response.content, PDF)
        self.assertEqual(response.headers["content-type"], "application/pdf")
        self.assertEqual(response.headers["x-content-type-options"], "nosniff")

    def test_other_tenant_or_line_is_not_found(self):
        for doc_id in ("doc-b", "doc-l2", "missing"):
            response = self.file(doc_id)
            self.assertEqual(response.status_code, 404)
            self.assertEqual(response.json()["detail"]["code"], "DOCUMENT_NOT_FOUND")
        self.assertEqual(self.file("doc-1", {"tenant_id": "tenant-a"}).status_code, 400)
        self.assertEqual(self.client.post("/rag/documents/file", json={"context": SCOPE}).status_code, 400)

    def test_unapproved_or_failed_document_is_not_served(self):
        for doc_id in ("doc-2", "doc-3"):
            response = self.file(doc_id)
            self.assertEqual(response.status_code, 409)
            self.assertEqual(response.json()["detail"]["code"], "DOCUMENT_NOT_VIEWABLE")

    def test_changed_missing_or_unsafe_file_is_unavailable(self):
        path = Path(self.tmp.name) / "tenant-a" / "line-01" / "manual.pdf"
        path.write_bytes(PDF + b"tampered")
        self.assertEqual(self.file("doc-1").json()["detail"]["code"], "DOCUMENT_FILE_UNAVAILABLE")
        path.unlink()
        self.assertEqual(self.file("doc-1").status_code, 404)
        for name in ("../../tenant-b/line-01/manual.pdf", "/etc/hosts", "..", "a/b.pdf"):
            self.db["rag_documents"].rows[0]["filename"] = name
            self.assertEqual(self.file("doc-1").json()["detail"]["code"], "DOCUMENT_FILE_UNAVAILABLE")

    def test_no_file_source_configured(self):
        with patch.dict(os.environ, {"RAG_DOCUMENT_FILE_ROOT": ""}):
            self.assertEqual(self.file("doc-1").json()["detail"]["code"], "DOCUMENT_FILE_UNAVAILABLE")

    def test_mock_repository_is_unavailable(self):
        self.app_module.orchestrator = None
        self.assertEqual(self.client.post("/rag/documents", json={"context": SCOPE}).status_code, 503)


if __name__ == "__main__":
    unittest.main()


ADMIN = {"approvedForAi": True, "approverRole": "Admin", "approverUserId": "user-1",
         "approverName": "Tenant Admin", "approvedAt": "2026-11-23T10:00:00.000Z"}
WITHDRAWN = {"approvedForAi": False, "approverRole": "", "approverUserId": "", "approverName": "", "approvedAt": ""}


class Recorder:
    """Qdrant stand-in that records payload updates and can fail."""

    def __init__(self, fail=False):
        self.calls, self.fail = [], fail

    def __call__(self, method, url, body, timeout):
        if self.fail:
            raise repo_module.RepositoryUnavailable("down")
        self.calls.append((method, url, body))
        return {"result": True}


def approval_repo(rows, qdrant):
    cards = Collection([{"_id": "c-1", "doc_id": "doc-2", **SCOPE, "status": "active", "approval_status": "pending"}])
    db = Database(knowledge_cards=cards, rag_documents=Collection(rows))
    return QdrantMongoRepository(Settings(), db=db, request=qdrant), db


class PlatformApprovalTests(unittest.TestCase):
    NOW = "2026-11-23T10:00:01Z"

    def test_admin_approval_updates_index_then_register(self):
        qdrant = Recorder()
        repo, db = approval_repo([document("doc-2", approval_status="pending")], qdrant)
        summary, index_updated = repo.mirror_platform_approval("doc-2", SCOPE, ADMIN, self.NOW)
        self.assertTrue(index_updated)
        self.assertEqual(qdrant.calls[0][2]["payload"], {"approval_status": "approved"})
        self.assertEqual(qdrant.calls[0][2]["filter"]["must"][0], {"key": "doc_id", "match": {"value": "doc-2"}})
        self.assertEqual(db["knowledge_cards"].rows[0]["approval_status"], "approved")
        self.assertEqual((summary["approval_status"], summary["approved_by"], summary["approved_by_name"],
                          summary["approved_by_role"], summary["approval_source"], summary["searchable"]),
                         ("approved", "user-1", "Tenant Admin", "Admin", "platform", True))

    def test_approval_is_not_recorded_when_the_index_fails(self):
        repo, db = approval_repo([document("doc-2", approval_status="pending")], Recorder(fail=True))
        with self.assertRaises(repo_module.RepositoryUnavailable):
            repo.mirror_platform_approval("doc-2", SCOPE, ADMIN, self.NOW)
        self.assertEqual(db["rag_documents"].rows[0]["approval_status"], "pending")
        self.assertEqual(db["knowledge_cards"].rows[0]["approval_status"], "pending")

    def test_withdrawal_leaves_search_even_when_the_index_fails(self):
        repo, db = approval_repo([document("doc-2", approved_by="user-1", approval_source="platform")],
                                 Recorder(fail=True))
        db["knowledge_cards"].rows[0]["approval_status"] = "approved"
        summary, index_updated = repo.mirror_platform_approval("doc-2", SCOPE, WITHDRAWN, self.NOW)
        self.assertFalse(index_updated)
        self.assertEqual(db["knowledge_cards"].rows[0]["approval_status"], "pending")
        self.assertEqual((summary["approval_status"], summary["approved_by"], summary["searchable"]),
                         ("pending", None, False))

    def test_only_a_named_admin_approval_counts(self):
        for answer in ({**ADMIN, "approverRole": "Editor"}, {**ADMIN, "approverUserId": ""},
                       {**ADMIN, "approvedForAi": "true"}, {}):
            repo, _db = approval_repo([document("doc-2", approval_status="pending")], Recorder())
            summary, _ = repo.mirror_platform_approval("doc-2", SCOPE, answer, self.NOW)
            self.assertEqual(summary["approval_status"], "pending", answer)

    def test_erp_documents_and_other_scopes_are_refused(self):
        repo, _db = approval_repo([document("doc-2", source_system="erp")], Recorder())
        with self.assertRaises(repo_module.NotPlatformDocument):
            repo.mirror_platform_approval("doc-2", SCOPE, ADMIN, self.NOW)
        repo, _db = approval_repo([document("doc-2", tenant_id="tenant-b")], Recorder())
        self.assertEqual(repo.mirror_platform_approval("doc-2", SCOPE, ADMIN, self.NOW), (None, False))

    def test_routes(self):
        from fastapi.testclient import TestClient
        app_module = importlib.import_module("doc03_wsd.app")
        repo, _db = approval_repo([document("doc-2", approval_status="pending", submodel_kind="bom",
                                            id_short="SourceFile", sku_id="SKU1")], Recorder())
        previous = app_module.orchestrator
        app_module.orchestrator = PACKAGE.RAGOrchestrator(repository=repo)
        try:
            client = TestClient(app_module.app)  # no context manager: startup would replace the repository
            slot = client.post("/rag/documents/slot", json={"context": SCOPE, "doc_id": "doc-2"})
            self.assertEqual(slot.json(), {"doc_id": "doc-2", "source_system": "vcpps", "submodel_kind": "bom",
                                           "id_short": "SourceFile", "sku_id": "SKU1", "status": "indexed"})
            other = {"tenant_id": "tenant-b", "vcpps_id": "line-01"}
            self.assertEqual(client.post("/rag/documents/slot", json={"context": other, "doc_id": "doc-2"})
                             .status_code, 404)
            mirrored = client.post("/rag/documents/approval",
                                   json={"context": SCOPE, "doc_id": "doc-2", "approval": ADMIN})
            self.assertEqual(mirrored.status_code, 200, mirrored.text)
            self.assertTrue(mirrored.json()["index_updated"])
            self.assertEqual(mirrored.json()["document"]["approval_status"], "approved")
            self.assertEqual(client.post("/rag/documents/approval", json={"context": SCOPE, "doc_id": "doc-2",
                                                                          "approval": "yes"}).status_code, 400)
        finally:
            app_module.orchestrator = previous
