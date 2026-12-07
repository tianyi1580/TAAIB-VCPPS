"""Validate synthetic PDFs independently with pypdf, without calling ingestion/search."""
from __future__ import annotations

import argparse
import hashlib
import json
from pathlib import Path

from pypdf import PdfReader


DEFAULT_ROOT = Path(__file__).resolve().parents[2] / "services/rag-ingest/fixtures/synthetic"


def require(condition, message):
    if not condition:
        raise ValueError(message)


def load(path):
    return json.loads(path.read_text(encoding="utf-8"))


def normalize(text):
    return " ".join(text.split())


def local_file(folder, filename):
    require(isinstance(filename, str) and Path(filename).name == filename and filename not in {"", ".", ".."},
            "Manifest filename must be a local basename")
    path = folder / filename
    require(path.resolve().parent == folder.resolve(), "Manifest file escapes its scope folder")
    return path


def verify(root):
    root = root.resolve()
    manifests = sorted(root.glob("*/*/manifest.json"))
    require(len(manifests) == 3, "Expected three scope manifests")
    scopes, canaries, scan_count, text_count = {}, {}, 0, 0
    indexed_paths = set()
    for path in manifests:
        manifest = load(path)
        require(manifest.get("schema_version") == "1.0" and manifest.get("synthetic") is True,
                "Manifest must declare synthetic schema 1.0")
        scope = (manifest["tenant_id"], manifest["vcpps_id"])
        require(scope not in scopes and tuple(path.relative_to(root).parts[:2]) == scope,
                "Duplicate or misplaced scope manifest")
        require(manifest.get("aas_shell_id"), "Missing AAS scope")
        docs, slots, text_in_scope, canary_in_scope = {}, set(), 0, 0
        for document in manifest["documents"]:
            filename = document["file"]
            file = local_file(path.parent, filename)
            require(filename not in docs and file.suffix == ".pdf", "Duplicate or non-PDF entry")
            slot = (document["submodel_id"], document["id_short"])
            require(slot not in slots, "Multiple files in the same AAS slot")
            slots.add(slot)
            for field in ("submodel_id", "submodel_kind", "id_short", "doc_type", "meta",
                          "approval_status", "confidentiality"):
                require(document.get(field), f"Missing document metadata: {field}")
            require(document["submodel_kind"] in {"machinery", "process_area", "maintenance", "bom"},
                    "Invalid submodel kind")
            require(document["mime_type"] == "application/pdf", "Wrong MIME type")
            require(file.stat().st_size == document["size_bytes"], "PDF size mismatch")
            require(hashlib.sha256(file.read_bytes()).hexdigest() == document["content_sha256"], "PDF hash mismatch")
            reader = PdfReader(file, strict=True)
            expect = document["fixture_expectations"]
            require(not reader.is_encrypted, "Encrypted fixture")
            require(len(reader.pages) == expect["page_count"] >= 1, "Wrong PDF page count")
            pages = [normalize(page.extract_text() or "") for page in reader.pages]
            if expect["text_layer"]:
                require(all(len(text) > 100 and "SYNTHETIC TEST DATA" in text for text in pages),
                        "Missing extractable text or synthetic page label")
                require(expect["status_after_sync_approve"] == "indexed", "Wrong text-PDF expectation")
                text_in_scope += 1
                text_count += 1
            else:
                require(all(not text for text in pages), "Scanned PDF must have no extractable text")
                require(all(len(page.images) >= 1 for page in reader.pages), "Scan must have visible raster content")
                require(expect["failure_code"] == "PARSE_EMPTY" and expect["status_after_sync_approve"] == "failed"
                        and expect["chunk_count"] == 0 and expect["point_count"] == 0,
                        "Scan must expect failed/PARSE_EMPTY and zero cards/points")
                scan_count += 1
            if expect["is_canary"]:
                phrase = expect["canary_phrase"]
                require(phrase and phrase not in canaries, "Duplicate or missing canary phrase")
                require(phrase in " ".join(pages), "Canary is absent from its PDF")
                canaries[phrase] = scope
                canary_in_scope += 1
            docs[filename] = pages
            indexed_paths.add(file.relative_to(root).as_posix())
        require(3 <= text_in_scope <= 5 and canary_in_scope == 1, "Need 3-5 text PDFs and one canary per vCPPS")
        scopes[scope] = docs
    require(len({tenant for tenant, _ in scopes}) == 2, "Expected two tenants")
    require(len({line for _, line in scopes}) == 3, "Expected three distinct vCPPS")
    require(scan_count == 1 and text_count == 12, "Expected twelve text PDFs and one image-only PDF")
    require(indexed_paths == {p.relative_to(root).as_posix() for p in root.rglob("*.pdf")}, "Unlisted PDF")
    for phrase, owner in canaries.items():
        for scope, docs in scopes.items():
            occurrences = sum(phrase in " ".join(pages) for pages in docs.values())
            require(occurrences == (1 if scope == owner else 0), "Canary phrase leaks into another document/scope")

    questions = load(root / "questions.json")
    require(questions.get("synthetic") is True, "Questions must be synthetic")
    require(len(questions["answerable"]) == 20 and len(questions["out_of_scope"]) == 5,
            "Expected twenty answerable and five out-of-scope questions")
    ids, coverage = set(), set()
    for row in questions["answerable"]:
        require(row["id"] not in ids and row["query"].strip(), "Duplicate/empty question")
        ids.add(row["id"])
        scope = (row["context"]["tenant_id"], row["context"]["vcpps_id"])
        require(scope in scopes and row["expected"], "Unknown question scope or no ground truth")
        for answer in row["expected"]:
            pages = scopes[scope].get(answer["filename"], [])
            require(isinstance(answer["page"], int) and 1 <= answer["page"] <= len(pages), "Invalid answer page")
            require(normalize(answer["answer_quote"]) in pages[answer["page"] - 1], "Answer quote absent from cited page")
        coverage.add(scope)
    require(coverage == set(scopes), "Questions must cover every scope")

    isolation = load(root / "isolation-cases.json")["cases"]
    require(len(isolation) == 6, "Expected all six directed cross-vCPPS isolation cases")
    pairs = set()
    for row in questions["out_of_scope"] + isolation:
        require(row["id"] not in ids and row["query"].strip(), "Duplicate/empty negative case")
        ids.add(row["id"])
        scope = (row["context"]["tenant_id"], row["context"]["vcpps_id"])
        require(scope in scopes, "Unknown negative-case scope")
        require(row["expected_results"] == [] and row["expected_llm_calls"] == 0, "Wrong negative expectation")
        require(set(row["expected_codes"]) == {"R_NO_SCOPED_EVIDENCE", "R_NO_MATCH"}, "Wrong gap codes")
        if "forbidden_phrase" in row:
            phrase = row["forbidden_phrase"]
            require(phrase in canaries and canaries[phrase] != scope, "Canary negative test uses its owning scope")
            require(all(phrase not in " ".join(pages) for pages in scopes[scope].values()), "Forbidden phrase is in target scope")
        if "source_context" in row:
            source = (row["source_context"]["tenant_id"], row["source_context"]["vcpps_id"])
            require(source == canaries[row["forbidden_phrase"]], "Wrong isolation source scope")
            pairs.add((source, scope))
    require(pairs == {(a, b) for a in scopes for b in scopes if a != b}, "Incomplete isolation pairs")

    hashes = load(root / "checksums.json")["files"]
    files = {p.relative_to(root).as_posix() for p in root.rglob("*") if p.is_file()
             and p.suffix in {".pdf", ".json"} and p.name != "checksums.json"}
    require(set(hashes) == files, "Checksum catalog does not match corpus assets")
    for filename, digest in hashes.items():
        file = root / filename
        require(file.resolve().is_relative_to(root), "Checksum path escapes corpus")
        require(hashlib.sha256(file.read_bytes()).hexdigest() == digest, "Checksum mismatch: " + filename)
    return {"synthetic": True, "scopes": 3, "tenants": 2, "text_pdfs": text_count,
            "image_only_pdfs": scan_count, "answerable_questions": 20, "out_of_scope_questions": 5,
            "isolation_cases": len(isolation), "verified_assets": len(hashes),
            "verification": "PDF contents and ground truth only; ingestion/retrieval not exercised"}


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--root", type=Path, default=DEFAULT_ROOT)
    args = parser.parse_args()
    print(json.dumps(verify(args.root), indent=2))
