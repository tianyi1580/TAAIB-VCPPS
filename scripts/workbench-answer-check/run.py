#!/usr/bin/env python3
"""Run the synthetic labelled questions through the real workbench path, with stand-in stores.

ws-b, ws-c and ws-d run as separate processes and talk over HTTP, started the way their Dockerfiles
start them, using the real Seed router, adapters, normalizers, ws-d repository and ws-c answer path.
ws-a and the LLM are always stand-ins unless --real-llm is given, which uses LLM_API_URL and
LLM_API_TOKEN from the environment.

By default MongoDB, Qdrant and embeddings are stand-ins too, so no Docker is needed. That checks that the
services fit together and says nothing about retrieval quality, because the stand-in embeddings are a
word hash. --real-stores uses the local RAG stack on its published ports, with the synthetic corpus
already ingested and approved, and also reports retrieval against the labelled pages.

The evidence is synthetic either way: this is not deployment or live acceptance evidence.
"""
import argparse
import hashlib
import json
import math
import os
from pathlib import Path
import re
import shutil
import socket
import subprocess
import sys
import tempfile
import threading
import time
import urllib.error
import urllib.request

from fastapi import FastAPI, Header, Request
import uvicorn


def _allocate_ports(*preferred: int) -> list[int]:
    chosen: list[int] = []
    held: list[socket.socket] = []
    try:
        for port in preferred:
            sock = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
            sock.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
            try:
                sock.bind(("127.0.0.1", port))
            except OSError:
                sock.bind(("127.0.0.1", 0))
            chosen.append(sock.getsockname()[1])
            held.append(sock)
    finally:
        for sock in held:
            sock.close()
    return chosen


REPO = Path(__file__).resolve().parents[2]
FIXTURES = REPO / "services/rag-ingest/fixtures/synthetic"
WS_D, WS_B, WS_C, HOST = _allocate_ports(19000, 19001, 19002, 19003)
# line-empty has no documents, which gives a no-evidence case the stand-in embeddings cannot blur.
TENANTS = {"tenant-a": ["line-01", "line-02", "line-empty"], "tenant-b": ["line-03"]}
COLLECTION = "rag_chunks__bge_small_en_v1_5__384"
DIM = 384
MIN_SCORE = "0.2"
llm_calls = []
points = []


def embed(text):
    vector = [0.0] * DIM
    for word in re.findall(r"[a-z0-9-]+", text.lower()):
        vector[int(hashlib.md5(word.encode()).hexdigest(), 16) % DIM] += 1.0
    norm = math.sqrt(sum(v * v for v in vector)) or 1.0
    return [v / norm for v in vector]


def build_corpus():
    """Cards and documents from the labelled answers and the isolation canaries."""
    questions = json.loads((FIXTURES / "questions.json").read_text())
    isolation = json.loads((FIXTURES / "isolation-cases.json").read_text())["cases"]
    passages = [(q["context"], e["filename"], e["page"], e["answer_quote"]) for q in questions["answerable"] for e in q["expected"]]
    passages += [(c["source_context"], "isolation-canary.pdf", 1, f"{c['query']} The marker is {c['forbidden_phrase']}.") for c in isolation]
    cards, documents = {}, {}
    for context, filename, page, text in passages:
        tenant, vcpps = context["tenant_id"], context["vcpps_id"]
        doc_id = f"{tenant}-{vcpps}-{filename}"
        card_id = hashlib.md5(f"{doc_id}-{page}-{text}".encode()).hexdigest()
        common = {"tenant_id": tenant, "vcpps_id": vcpps, "approval_status": "approved"}
        documents[doc_id] = {"_id": doc_id, **common, "status": "indexed", "filename": filename}
        cards[card_id] = {
            "_id": card_id, **common, "status": "active", "doc_id": doc_id, "filename": filename,
            "doc_title": filename.removesuffix(".pdf"), "doc_version": "v1", "text": text,
            "locations": [{"page": page, "bbox": [0, 0, 1, 1]}],
        }
    for card in cards.values():
        points.append({"id": card["_id"], "vector": embed(card["text"]), "payload": card})
    return {"cards": list(cards.values()), "documents": list(documents.values())}


def host_app():
    app = FastAPI()

    @app.get("/api/session")
    def session(authorization: str = Header(default="")):
        tenant = authorization.removeprefix("Bearer ")
        return {"authenticated": tenant in TENANTS, "userId": f"operator-{tenant}", "tenantId": tenant,
                "tenantSource": "vcpps_api_subscription_tenant"}

    @app.get("/api/vcpps-list")
    def vcpps_list(tenantId: str = ""):
        return {"source": "live", "items": [{"id": v, "tenant_id": tenantId} for v in TENANTS.get(tenantId, [])]}

    @app.get("/api/vcpps-context")
    def vcpps_context(vcppsId: str = ""):
        # Match ws-a's actual metadata shape. Names are the synthetic corpus labels.
        names = {"line-01": "Amber Carton Line", "line-02": "Cobalt Pouch Line", "line-03": "Violet Tray Line"}
        return {"vcpps_id": vcppsId, "display_name": names.get(vcppsId, vcppsId),
                "available_skus": [], "status": "active"}

    @app.get("/api/plant-hierarchy/v2")
    def hierarchy():
        return {"items": [{"id": "plant", "summary": "Synthetic plant hierarchy"}]}

    @app.get("/health")
    def health():
        return {"status": "ok", "dim": DIM}

    @app.post("/embed")
    async def embeddings(request: Request):
        body = await request.json()
        return {"vectors": [embed(text) for text in body["texts"]], "dim": DIM}

    @app.get("/collections")
    def collections():
        return {"result": {"collections": [{"name": COLLECTION}]}}

    @app.get("/collections/{name}")
    def collection(name: str):
        return {"result": {"config": {"params": {"vectors": {"size": DIM}}}}}

    @app.post("/collections/{name}/points/search")
    async def search(name: str, request: Request):
        body = await request.json()
        must = body["filter"]["must"]
        hits = []
        for point in points:
            if all(point["payload"].get(rule["key"]) == rule["match"]["value"] for rule in must):
                score = sum(a * b for a, b in zip(body["vector"], point["vector"]))
                if score >= body["score_threshold"]:
                    hits.append({"id": point["id"], "score": score})
        hits.sort(key=lambda hit: hit["score"], reverse=True)
        return {"result": hits[: body["limit"]]}

    @app.post("/v1/chat/completions")
    async def llm(request: Request):
        prompt = (await request.json())["messages"][-1]["content"]
        llm_calls.append(prompt)
        numbered = re.findall(r"^\[(\d+)\] \(R,", prompt, flags=re.M) or re.findall(r"^\[(\d+)\] ", prompt, flags=re.M)
        return {"result": f"According to the evidence [{numbered[0]}]." if numbered else "No evidence."}

    return app


def wait_ready(url, seconds=60, proc=None, log_path=None):
    deadline = time.time() + seconds
    while time.time() < deadline:
        if proc is not None and proc.poll() is not None:
            detail = log_path.read_text(errors="ignore")[-1500:] if log_path and log_path.exists() else ""
            raise RuntimeError(f"Process exited ({proc.returncode}) before ready ({url}):\n{detail}")
        try:
            with urllib.request.urlopen(url, timeout=2):
                return
        except OSError:
            time.sleep(0.3)
    raise RuntimeError(f"Not ready: {url}")


def start_services(workdir, corpus, real_llm, real_stores):
    logs = []

    def spawn(name, cwd, module, port, env):
        log = open(workdir / f"{name}.log", "w")
        logs.append(log)
        # Never inherit client source bindings/credentials into a default synthetic run.
        clean_env = {key: value for key,value in os.environ.items() if not key.startswith(
            ("TAAIB_", "WORKBENCH_", "WS_A_", "WS_C_", "WS_D_", "MONGO", "QDRANT_", "EMBEDDING", "LLM_"))}
        return subprocess.Popen(
            [sys.executable, "-m", "uvicorn", module, "--host", "127.0.0.1", "--port", str(port), "--log-level", "warning"],
            cwd=cwd, env={**clean_env, "PYTHONDONTWRITEBYTECODE": "1", "PYTHON_DOTENV_DISABLED": "1",
                          "TAAIB_WORKBENCH_AUDIT_STORE": "memory", **env}, stdout=log, stderr=subprocess.STDOUT,
        )

    if real_stores:
        ws_d = spawn("ws-d", REPO / "services/ws-d-knowledge-rag", "app:app", WS_D, {
            "RAG_REPOSITORY": "qdrant",
            "MONGO_URI": "mongodb://127.0.0.1:27017",
            "QDRANT_URL": "http://127.0.0.1:6333",
            "EMBEDDINGS_URL": "http://127.0.0.1:8080",
        })
    else:
        # ws-d with the real repository; only the Mongo client is replaced, and seeded here.
        ws_d_dir = workdir / "ws-d"
        ws_d_dir.mkdir()
        (ws_d_dir / "corpus.json").write_text(json.dumps(corpus))
        (ws_d_dir / "wsd_local.py").write_text(
            "import copy, functools, json, os, sys, types\n"
            "try:\n"
            "    import mongomock, mongomock.store, pymongo\n"
            "    pymongo.MongoClient = functools.partial(mongomock.MongoClient, _store=mongomock.store.ServerStore())\n"
            "except ImportError:\n"
            "    pymongo = sys.modules.setdefault('pymongo', types.ModuleType('pymongo'))\n"
            "    def _match(r, q):\n"
            "        return all(r.get(k) in v['$in'] if isinstance(v, dict) and '$in' in v else r.get(k) == v for k, v in q.items())\n"
            "    class _Col:\n"
            "        def __init__(self): self.rows = []\n"
            "        def insert_many(self, items): self.rows.extend(copy.deepcopy(items))\n"
            "        def find(self, q=None): return [copy.deepcopy(r) for r in self.rows if _match(r, q or {})]\n"
            "        def find_one(self, q=None): return next(iter(self.find(q)), None)\n"
            "        def count_documents(self, q=None): return len(self.find(q))\n"
            "    class _DB(dict):\n"
            "        def __missing__(self, k): self[k] = _Col(); return self[k]\n"
            "        def command(self, name): return {'ok': 1}\n"
            "    _STORE = {}\n"
            "    class _Client:\n"
            "        def __init__(self, *a, **kw): pass\n"
            "        def __getitem__(self, k): return _STORE.setdefault(k, _DB())\n"
            "        def close(self): pass\n"
            "    pymongo.MongoClient = _Client\n"
            "db = pymongo.MongoClient(os.environ['MONGO_URI'])[os.environ['MONGO_DB_NAME']]\n"
            "corpus = json.load(open('corpus.json'))\n"
            "db['knowledge_cards'].insert_many(corpus['cards'])\n"
            "db['rag_documents'].insert_many(corpus['documents'])\n"
            "import app as ws_d\n"
            "app = ws_d.app\n"
        )
        ws_d = spawn("ws-d", ws_d_dir, "wsd_local:app", WS_D, {
            "PYTHONPATH": os.pathsep.join([str(ws_d_dir), str(REPO / "services/ws-d-knowledge-rag")]),
            "RAG_REPOSITORY": "qdrant",
            "RAG_MIN_SCORE": MIN_SCORE,
            "MONGO_URI": "mongodb://127.0.0.1:27017",
            "MONGO_DB_NAME": "workbench_check",
            "QDRANT_URL": f"http://127.0.0.1:{HOST}",
            "QDRANT_COLLECTION": COLLECTION,
            "EMBEDDINGS_URL": f"http://127.0.0.1:{HOST}",
        })

    # ws-c, as in its Dockerfile: app.py is copied to ws_c_app.py so `app` stays the backend package.
    ws_c_dir = workdir / "ws-c"
    ws_c_dir.mkdir()
    shutil.copy(REPO / "services/ws-c-agentic-orchestration/app.py", ws_c_dir / "ws_c_app.py")
    llm_env = ({"LLM_API_URL": os.environ["LLM_API_URL"], "LLM_API_TOKEN": os.environ["LLM_API_TOKEN"],
                "LLM_VERIFY_TLS": "true"} if real_llm else
               {"LLM_API_URL": f"http://127.0.0.1:{HOST}/v1/chat/completions", "LLM_API_TOKEN": "local-fake"})
    module = "ws_c_app:app"
    ws_c = spawn("ws-c", ws_c_dir, module, WS_C, {
        "PYTHONPATH": os.pathsep.join([str(ws_c_dir), str(REPO / "backend"), str(REPO / "services/five-source-workbench/src")]),
        "TAAIB_SOURCE_AAS_BASE_URL": f"http://127.0.0.1:{HOST}",
        "TAAIB_SOURCE_RAG_BASE_URL": f"http://127.0.0.1:{WS_D}",
        "WS_A_BASE_URL": f"http://127.0.0.1:{HOST}", **llm_env})

    # ws-b, as in its Dockerfile, with the adapters pointed at local ports instead of the compose names.
    ws_b_dir = workdir / "ws-b"
    ws_b_dir.mkdir()
    (ws_b_dir / "wsb_local.py").write_text(
        "import app as ws_b\n"
        "from taaib_workbench.domain.enums import SourceCode\n"
        "app = ws_b.app\n"
    )
    ws_b = spawn("ws-b", ws_b_dir, "wsb_local:app", WS_B, {
        "PYTHONPATH": os.pathsep.join([str(ws_b_dir), str(REPO / "services/ws-b-knowledge-rag"), str(REPO / "services/five-source-workbench/src")]),
        "WS_D_BASE_URL": f"http://127.0.0.1:{WS_D}",
        "WS_C_BASE_URL": f"http://127.0.0.1:{WS_C}",
        "WS_A_BASE_URL": f"http://127.0.0.1:{HOST}",
        "TAAIB_WORKBENCH_AUDIT_STORE": "memory",
    })
    try:
        for name, port, proc in (("ws-d", WS_D, ws_d), ("ws-c", WS_C, ws_c), ("ws-b", WS_B, ws_b)):
            wait_ready(f"http://127.0.0.1:{port}/health", proc=proc, log_path=workdir / f"{name}.log")
    except Exception:
        for proc in (ws_d, ws_c, ws_b):
            proc.terminate()
        for log in logs:
            log.close()
        raise
    return [ws_d, ws_c, ws_b], logs


def ask(question, context, tenant=None):
    request = urllib.request.Request(
        f"http://127.0.0.1:{WS_B}/rag/workbench/query/execute",
        data=json.dumps({"question": question, "context": context}).encode(),
        headers={"Content-Type": "application/json", "Authorization": f"Bearer {tenant or context['tenant_id']}"},
        method="POST",
    )
    with urllib.request.urlopen(request, timeout=180) as response:
        return json.loads(response.read())


def replay(correlation_id, tenant):
    request = urllib.request.Request(
        f"http://127.0.0.1:{WS_B}/rag/workbench/evidence/{correlation_id}",
        headers={"Authorization": f"Bearer {tenant}"},
    )
    try:
        with urllib.request.urlopen(request, timeout=30) as response:
            return response.status, json.loads(response.read())
    except urllib.error.HTTPError as error:
        return error.code, None


def document_hits(result):
    hits = []
    for item in result.get("evidence", []):
        if item.get("source") == "R":
            data = item.get("structured_data") or {}
            hits += [{"evidence_id": item["evidence_id"], "filename": data.get("filename"), "page": c.get("page")}
                     for c in item.get("citations", [])]
    return hits


def check_answerable(question):
    before = len(llm_calls)
    result = ask(question["query"], question["context"])
    expected = {(e["filename"], e["page"]) for e in question["expected"]}
    answer = result.get("answer") or {}
    cited = set(answer.get("cited_evidence_ids") or [])
    hits = document_hits(result)
    return {
        "id": question["id"],
        "outcome": answer.get("outcome"),
        "r_selected": any(d.get("source") == "R" and d.get("selected") for d in result.get("plan", {}).get("decisions", [])),
        "has_page_citation": any(h["page"] for h in hits),
        "expected_page_in_evidence": any((h["filename"], h["page"]) in expected for h in hits),
        "expected_page_cited": any((h["filename"], h["page"]) in expected and h["evidence_id"] in cited for h in hits),
        "gap_codes": sorted({gap["code"] for gap in result.get("gaps", [])}),
        "llm_calls": len(llm_calls) - before,
        "correlation_id": result.get("correlation_id"),
        "tenant": question["context"]["tenant_id"],
        "answer": (answer.get("text") or "")[:400],
    }


def check_refusal(case):
    before = len(llm_calls)
    result = ask(case["query"], case["context"])
    return {
        "id": case["id"],
        "outcome": (result.get("answer") or {}).get("outcome"),
        "llm_calls": len(llm_calls) - before,
        "gap_codes": sorted({gap["code"] for gap in result.get("gaps", [])}),
        "forbidden_absent": not case.get("forbidden_phrase") or case["forbidden_phrase"] not in json.dumps(result),
        "answer": ((result.get("answer") or {}).get("text") or "")[:300],
    }


def search_top5(question):
    """Retrieval alone, without the Director: is a labelled document and page in the top 5?"""
    request = urllib.request.Request(
        f"http://127.0.0.1:{WS_D}/rag/search",
        data=json.dumps({"query": question["query"], "context": question["context"], "top_k": 5}).encode(),
        headers={"Content-Type": "application/json"},
        method="POST",
    )
    with urllib.request.urlopen(request, timeout=60) as response:
        results = json.loads(response.read())["results"]
    expected = {(e["filename"], e["page"]) for e in question.get("expected", [])}
    rank = None
    for index, hit in enumerate(results, 1):
        card = hit["card"]
        pages = {(card.get("filename"), location.get("page")) for location in card.get("locations", [])}
        if pages & expected:
            rank = index
            break
    return {"id": question["id"], "results": len(results), "rank": rank,
            "top_score": results[0]["score"] if results else None}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--real-llm", action="store_true")
    parser.add_argument("--real-stores", action="store_true")
    parser.add_argument("--limit", type=int, help="Answerable questions to run")
    parser.add_argument("--answers-only", action="store_true", help="Skip the isolation cases")
    parser.add_argument("--out", type=Path, default=REPO / "regression-output/workbench-answer-check")
    args = parser.parse_args()

    corpus = None if args.real_stores else build_corpus()
    server = uvicorn.Server(uvicorn.Config(host_app(), host="127.0.0.1", port=HOST, log_level="warning"))
    threading.Thread(target=server.run, daemon=True).start()
    wait_ready(f"http://127.0.0.1:{HOST}/health")

    questions = json.loads((FIXTURES / "questions.json").read_text())
    isolation = json.loads((FIXTURES / "isolation-cases.json").read_text())["cases"]
    args.out.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory() as tmp:
        workdir = Path(tmp)
        processes, logs = start_services(workdir, corpus, args.real_llm, args.real_stores)
        try:
            retrieval = [search_top5(q) for q in questions["answerable"]] if args.real_stores else []
            out_of_scope = [search_top5(q) for q in questions["out_of_scope"]] if args.real_stores else []
            refused_out_of_scope = [] if args.answers_only else [check_refusal(q) for q in questions["out_of_scope"]]
            answerable = [check_answerable(q) for q in questions["answerable"][: args.limit]]
            refused = [] if args.answers_only else [check_refusal(c) for c in isolation]
            before = len(llm_calls)
            no_match = ask("What does the manual say about startup?", {"tenant_id": "tenant-a", "vcpps_id": "line-empty"})
            no_match_summary = {
                "outcome": (no_match.get("answer") or {}).get("outcome"),
                "llm_calls": len(llm_calls) - before,
                "gap_codes": sorted({gap["code"] for gap in no_match.get("gaps", [])}),
                "text": (no_match.get("answer") or {}).get("text"),
            }
            first = answerable[0]
            same_status, stored = replay(first["correlation_id"], first["tenant"])
            other = "tenant-b" if first["tenant"] != "tenant-b" else "tenant-a"
            cross_status, _ = replay(first["correlation_id"], other)
        finally:
            for process in processes:
                process.terminate()
            for process in processes:
                process.wait(timeout=15)
            for log in logs:
                log.close()
            for name in ("ws-b", "ws-c", "ws-d"):
                shutil.copy(workdir / f"{name}.log", args.out / f"{name}.log")

    (args.out / "replay-example.json").write_text(json.dumps({
        "environment": {"data": "synthetic corpus", "host": "stand-in", "stores": "real local" if args.real_stores else "stand-in",
                        "llm": "real" if args.real_llm else "fake"},
        "record": stored,
    }, indent=2) + "\n")
    summary = {
        "stores": "real" if args.real_stores else "stand-in",
        "retrieval_correct_page_top5": sum(r["rank"] is not None for r in retrieval),
        "retrieval_questions": len(retrieval),
        "out_of_scope_empty_search": sum(r["results"] == 0 for r in out_of_scope),
        # Only the fake LLM counts calls; a real LLM call is not visible to this process.
        "out_of_scope_no_llm": None if args.real_llm else sum(r["llm_calls"] == 0 for r in refused_out_of_scope),
        "out_of_scope_declined": sum(r["outcome"] == "no_evidence" for r in refused_out_of_scope),
        "out_of_scope_forbidden_absent": sum(r["forbidden_absent"] for r in refused_out_of_scope),
        "out_of_scope": len(refused_out_of_scope),
        "llm": "real" if args.real_llm else "fake",
        "answerable": len(answerable),
        "outcomes": {o: sum(r["outcome"] == o for r in answerable) for o in sorted({str(r["outcome"]) for r in answerable})},
        "r_selected": sum(r["r_selected"] for r in answerable),
        "with_page_citation": sum(r["has_page_citation"] for r in answerable),
        "expected_page_cited": sum(r["expected_page_cited"] for r in answerable),
        "isolation_cases": len(refused),
        "isolation_forbidden_absent": sum(r["forbidden_absent"] for r in refused),
        "isolation_declined": sum(r["outcome"] == "no_evidence" for r in refused),
        "no_match": no_match_summary,
        "replay_same_tenant": same_status,
        "replay_question_kept": bool(stored and stored.get("question")),
        "replay_other_tenant": cross_status,
    }
    (args.out / "results.json").write_text(json.dumps(
        {"summary": summary, "retrieval": retrieval, "out_of_scope_search": out_of_scope, "answerable": answerable,
         "out_of_scope": refused_out_of_scope, "isolation": refused}, indent=2))
    print(json.dumps(summary, indent=2))


if __name__ == "__main__":
    main()
