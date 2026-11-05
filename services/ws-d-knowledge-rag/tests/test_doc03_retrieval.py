"""Offline DOC-03 scope, lifecycle, HTTP and legacy regression tests."""
import copy
import importlib
import importlib.util
import os
from pathlib import Path
import sys
import unittest
from unittest.mock import patch

# Avoid flat-module collisions with rag-ingest/embeddings when run in one suite.
ROOT = Path(__file__).resolve().parents[1]
SPEC = importlib.util.spec_from_file_location("doc03_wsd", ROOT / "__init__.py",
                                            submodule_search_locations=[str(ROOT)])
PACKAGE = importlib.util.module_from_spec(SPEC)
sys.modules[SPEC.name] = PACKAGE
SPEC.loader.exec_module(PACKAGE)
repo_module = importlib.import_module("doc03_wsd.repository")
QdrantMongoRepository = repo_module.QdrantMongoRepository
Settings = repo_module.Settings
ScopeError = repo_module.ScopeError
RepositoryUnavailable = repo_module.RepositoryUnavailable

SCOPE = {"tenant_id": "tenant-a", "vcpps_id": "line-01"}


def matches(row, query):
    return all(row.get(k) in v["$in"] if isinstance(v, dict) else row.get(k) == v for k, v in query.items())


class Collection:
    def __init__(self, rows):
        self.rows = rows
        self.queries = []

    def find(self, query):
        self.queries.append(query)
        return [copy.deepcopy(r) for r in self.rows if matches(r, query)]

    def find_one(self, query):
        return next(iter(self.find(query)), None)

    def count_documents(self, query):
        return len(self.find(query))


class Database(dict):
    def command(self, name):
        return {"ok": 1}


def make_repo():
    card = {"_id": "chunk-1", "doc_id": "doc-1", **SCOPE, "aas_shell_id": "aas-1",
            "status": "active", "approval_status": "approved", "doc_title": "Manual",
            "text": "1. Check the guard.\n2. Close the valve.", "doc_version": "v2",
            "filename": "manual.pdf", "locations": [{"page": 3, "bbox": [1, 2, 3, 4]}],
            "id_short": "OperatingManual", "submodel_kind": "machinery", "sku_id": "sku-1",
            "doc_type": "OperatingManual"}
    doc = {**card, "_id": "doc-1", "status": "indexed"}
    db = Database(knowledge_cards=Collection([card]), rag_documents=Collection([doc]))
    calls = []
    hits = [{"id": "chunk-1", "score": 0.8}]

    def request(method, url, body, timeout):
        calls.append((method, url, body))
        if url.endswith("/embed"):
            return {"vectors": [[0.01] * 384], "dim": 384}
        if url.endswith("/points/search"):
            return {"result": copy.deepcopy(hits)}
        if url.endswith("/collections"):
            return {"result": {"collections": []}}
        if url.endswith("/health"):
            return {"status": "ok", "dim": 384}
        return {"result": {"config": {"params": {"vectors": {"size": 384}}}}}

    return QdrantMongoRepository(Settings(), db=db, request=request), db, calls, hits


class RepositoryTests(unittest.TestCase):
    def setUp(self):
        self.repo, self.db, self.calls, self.hits = make_repo()

    def test_filter_applied_in_vector_search_and_mongo(self):
        result = self.repo.search("startup", {**SCOPE, "aas_shell_id": "aas-1"}, {"id_short": "OperatingManual"})
        body = self.calls[1][2]
        conditions = {r["key"]: r["match"]["value"] for r in body["filter"]["must"]}
        self.assertEqual(conditions, {**SCOPE, "aas_shell_id": "aas-1", "id_short": "OperatingManual",
                                      "status": "active", "approval_status": "approved"})
        self.assertEqual(body["score_threshold"], .35)
        self.assertEqual(body["limit"], 5)
        self.assertEqual(self.calls[0][2]["kind"], "query")
        self.assertEqual(result["results"][0]["card"]["locations"][0]["page"], 3)
        self.assertEqual(result["searched_scope"]["approved_documents"], 1)
        self.assertEqual(self.db["knowledge_cards"].queries[0]["tenant_id"], "tenant-a")

    def test_missing_scope_rejected_before_io(self):
        for scope in (None, {}, {"tenant_id": "tenant-a"}, {**SCOPE, "vcpps_id": " "},
                      {**SCOPE, "tenant_id": {"$ne": ""}}, {**SCOPE, "tenant_id": "DEFAULT"}):
            with self.subTest(scope=scope), self.assertRaises(ScopeError):
                self.repo.search("startup", scope)
        self.assertEqual(self.calls, [])

    def test_filter_overrides_and_bad_limits_are_rejected(self):
        for filters in ({"tenant_id": "other"}, {"status": "retired"}, {"doc_type": {"$ne": "x"}}):
            with self.assertRaises(ScopeError):
                self.repo.search("q", SCOPE, filters)
        for limit in (0, -1, 101, True, "5"):
            with self.assertRaises(ScopeError):
                self.repo.search("q", SCOPE, top_k=limit)
        self.assertEqual(self.calls, [])

    def test_each_scope_and_lifecycle_mismatch_is_dropped(self):
        for field, value in (("tenant_id", "tenant-b"), ("vcpps_id", "line-02"),
                             ("status", "retired"), ("status", "superseded"),
                             ("approval_status", "pending"), ("approval_status", "rejected")):
            with self.subTest(field=field, value=value):
                repo, db, _, _ = make_repo()
                db["knowledge_cards"].rows[0][field] = value
                self.assertEqual(repo.search("q", SCOPE)["results"], [])
                self.assertEqual(repo.get_cards(["chunk-1"], SCOPE), [])

    def test_parent_revocation_blocks_still_active_card(self):
        for field, value in (("approval_status", "pending"), ("status", "retired"),
                             ("status", "failed"), ("tenant_id", "tenant-b")):
            repo, db, _, _ = make_repo()
            db["rag_documents"].rows[0][field] = value
            self.assertEqual(repo.search("q", SCOPE)["results"], [])

    def test_explicit_recheck_rejects_rows_even_if_store_ignores_query(self):
        bad_card = {**self.db["knowledge_cards"].rows[0], "tenant_id": "tenant-b"}
        with patch.object(self.repo.cards, "find", return_value=[bad_card]):
            self.assertEqual(self.repo.search("q", SCOPE)["results"], [])
        bad_parent = {**self.db["rag_documents"].rows[0], "approval_status": "rejected"}
        with patch.object(self.repo.documents, "find", return_value=[bad_parent]):
            self.assertEqual(self.repo.get_cards(["chunk-1"], SCOPE), [])

    def test_configured_top_k_and_score_are_used(self):
        with patch.object(self.repo, "settings", Settings(top_k=3, min_score=.9)):
            result = self.repo.search("q", SCOPE)
        self.assertEqual(self.calls[1][2]["limit"], 3)
        self.assertEqual(self.calls[1][2]["score_threshold"], .9)
        self.assertEqual(result["results"], [])

    def test_card_batch_bounds(self):
        for ids in (None, "chunk-1", [""], [None], ["chunk-1"] * 101):
            with self.assertRaises(ScopeError):
                self.repo.get_cards(ids, SCOPE)
        self.assertEqual(self.repo.get_cards([], SCOPE), [])
        self.assertEqual(self.calls, [])

    def test_optional_narrowing_is_rechecked(self):
        for key in ("id_short", "submodel_kind", "sku_id", "doc_type"):
            self.assertEqual(self.repo.search("q", SCOPE, {key: "other"})["results"], [])
        self.assertEqual(self.repo.search("q", {**SCOPE, "aas_shell_id": "other"})["results"], [])

    def test_empty_and_low_score_results_keep_scope_counts(self):
        self.hits[0]["score"] = .1
        result = self.repo.search("q", SCOPE)
        self.assertEqual(result["results"], [])
        self.assertEqual(result["searched_scope"]["indexed_documents"], 1)
        self.db["rag_documents"].rows.clear()
        self.assertEqual(self.repo.search("q", SCOPE)["searched_scope"]["approved_documents"], 0)

    def test_order_duplicates_missing_cards(self):
        self.hits[:] = [{"id": "missing", "score": .9}, {"id": "chunk-1", "score": .8},
                        {"id": "chunk-1", "score": .7}]
        rows = self.repo.search("q", SCOPE)["results"]
        self.assertEqual([(r["chunk_id"], r["score"]) for r in rows], [("chunk-1", .8)])
        self.assertEqual(len(self.repo.get_cards(["chunk-1", "chunk-1", "missing"], SCOPE)), 1)

    def test_dependency_failures_are_not_empty_success(self):
        for suffix in ("/embed", "/points/search"):
            original = self.repo.request
            def request(method, url, body, timeout):
                if url.endswith(suffix):
                    raise TimeoutError("do not leak this message")
                return original(method, url, body, timeout)
            with patch.object(self.repo, "request", request), self.assertRaises(RepositoryUnavailable):
                self.repo.search("q", SCOPE)
        with patch.object(self.repo.cards, "find", side_effect=RuntimeError("secret")), self.assertRaises(RepositoryUnavailable):
            self.repo.search("q", SCOPE)

    def test_invalid_embedding_is_rejected(self):
        with patch.object(self.repo, "request", return_value={"vectors": [[1]], "dim": 384}), self.assertRaises(RepositoryUnavailable):
            self.repo.search("q", SCOPE)

    def test_legacy_mapping_and_unscoped_asset_denial(self):
        cards = self.repo.semantic_search("procedure", {"tenant_id": "tenant-a", "plant_id": "line-01"}, 5)
        self.assertEqual(cards[0]["card_id"], "chunk-1")
        self.assertEqual(cards[0]["content"], cards[0]["text"])
        self.assertEqual(cards[0]["metadata"]["plant"], "line-01")
        with self.assertRaises(ScopeError):
            self.repo.get_by_asset("machine-1", "SOP")

    def test_readiness_reports_real_dependencies(self):
        self.assertEqual(self.repo.readiness()["collection"], Settings().collection)
        with patch.object(self.repo, "request", side_effect=TimeoutError()):
            result = self.repo.readiness()
        self.assertEqual(result["qdrant"], "down")
        self.assertEqual(result["embeddings"], "down")


class ApiTests(unittest.TestCase):
    def setUp(self):
        from fastapi.testclient import TestClient
        self.app_module = importlib.import_module("doc03_wsd.app")
        self.repo, self.db, self.calls, _ = make_repo()
        self.orchestrator = PACKAGE.RAGOrchestrator(repository=self.repo)
        self.previous = self.app_module.orchestrator
        self.app_module.orchestrator = self.orchestrator
        # No lifespan: use the injected offline repository, not real MongoDB.
        self.client = TestClient(self.app_module.app)

    def tearDown(self):
        self.client.close()
        self.app_module.orchestrator = self.previous

    def test_selected_sources_are_required_unless_the_intent_marks_them_optional(self):
        director = self.app_module.orchestrator.director
        decisions = {d["source"]: d for d in director.plan_sources("What does the manual say?", {})["decisions"]}
        self.assertTrue(decisions["RAG_DOCUMENTS"]["selected"])
        self.assertTrue(decisions["RAG_DOCUMENTS"]["required"])
        self.assertFalse(decisions["ERP"]["required"])

    def test_equipment_questions_ask_the_aas_source_for_the_asset_hierarchy(self):
        director = self.app_module.orchestrator.director
        plan = lambda q: {d["source"]: d for d in director.plan_sources(q, {})["decisions"]}
        self.assertEqual(plan("What lockout steps apply before resetting the selected motor drive?")["AAS"]["capability"], "resolve_asset")
        self.assertEqual(plan("What is the startup procedure?")["AAS"]["capability"], "describe_context")

    def test_search_accepts_the_workbench_adapter_envelope(self):
        response = self.client.post("/rag/search", json={
            "context": SCOPE, "capability": "search", "parameters": {"question": "procedure"},
        })
        self.assertEqual(response.status_code, 200)
        self.assertTrue(response.json()["results"])

    def test_search_and_cards_contract(self):
        response = self.client.post("/rag/search", json={"query": "procedure", "context": SCOPE})
        self.assertEqual(response.status_code, 200, response.text)
        self.assertEqual(set(response.json()), {"results", "searched_scope", "latency_ms"})
        self.assertEqual(set(response.json()["results"][0]), {"chunk_id", "doc_id", "score", "card"})
        response = self.client.post("/rag/cards", json={"chunk_ids": ["chunk-1"], "context": SCOPE})
        self.assertEqual(response.json()["cards"][0]["doc_version"], "v2")

    def test_missing_scope_400_and_unavailable_503(self):
        for path, payload in (("/rag/search", {"query": "q"}), ("/rag/cards", {"chunk_ids": ["chunk-1"]})):
            self.assertEqual(self.client.post(path, json=payload).status_code, 400)
        self.assertEqual(self.calls, [])
        with patch.object(self.repo, "request", side_effect=TimeoutError("SECRET")):
            response = self.client.post("/rag/search", json={"query": "q", "context": SCOPE})
        self.assertEqual(response.status_code, 503)
        self.assertEqual(response.json()["detail"]["code"], "R_UNAVAILABLE")
        self.assertNotIn("SECRET", response.text)

    def test_legacy_route_shape_and_real_card(self):
        response = self.client.post("/rag/retrieve", json={"query": "What procedure should I follow?",
            "user_context": {"user_id": "test", "tenant_id": "tenant-a", "plant_id": "line-01"}})
        self.assertEqual(response.status_code, 200, response.text)
        self.assertEqual(set(response.json()), {"session_id", "evidence_cards", "evidence_count", "evidence_prompt"})
        self.assertEqual(response.json()["evidence_cards"][0]["card_id"], "chunk-1")

    def test_legacy_failure_visible_and_readiness_503(self):
        with patch.object(self.repo, "request", side_effect=TimeoutError()):
            response = self.client.post("/rag/retrieve", json={"query": "What procedure should I follow?",
                "user_context": {"user_id": "test", "tenant_id": "tenant-a", "plant_id": "line-01"}})
            self.assertEqual(response.status_code, 503)
            self.assertEqual(self.client.get("/ready").status_code, 503)

    def test_asset_strategy_still_uses_scoped_retrieval(self):
        with patch.object(self.orchestrator.director, "analyze_request", return_value={
            "rag_needed": True, "trigger": "procedure", "retrieval_params": {
                "strategy": "asset_specific", "scope": {"tenant_id": "tenant-a", "plant_id": "line-01"}}}):
            response = self.client.post("/rag/retrieve", json={"query": "Machine startup procedure",
                "user_context": {"user_id": "test", "tenant_id": "tenant-a", "plant_id": "line-01", "asset_ids": ["machine-1"]}})
        self.assertEqual(response.status_code, 200, response.text)
        self.assertEqual(response.json()["evidence_count"], 1)
        self.assertIn({"key": "vcpps_id", "match": {"value": "line-01"}}, self.calls[1][2]["filter"]["must"])

    def test_mode_selection_and_mock_not_used_for_new_endpoints(self):
        with patch.dict(os.environ, {"RAG_REPOSITORY": "mock"}):
            mock = PACKAGE.RAGOrchestrator()
        self.app_module.orchestrator = mock
        response = self.client.post("/rag/search", json={"query": "q", "context": SCOPE})
        self.assertEqual(response.status_code, 503)
        self.assertEqual(self.client.get("/modules/status").json()["helpers"]["repository"], "MongoDB (mock)")
        with patch.dict(os.environ, {"RAG_REPOSITORY": "invalid"}), self.assertRaises(ValueError):
            PACKAGE.RAGOrchestrator()
        orchestrator_module = importlib.import_module("doc03_wsd.rag_orchestrator")
        with patch.dict(os.environ, {"RAG_REPOSITORY": "qdrant"}), patch.object(
            orchestrator_module.QdrantMongoRepository, "__init__", return_value=None
        ), patch.object(orchestrator_module.QdrantMongoRepository, "settings", Settings(), create=True):
            live = PACKAGE.RAGOrchestrator()
        self.assertIsInstance(live.helpers.repository, QdrantMongoRepository)


if __name__ == "__main__":
    unittest.main()
