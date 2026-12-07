"""PDF asset contracts, regeneration, and deliberately broken ground truth."""
import importlib.util
import json
from pathlib import Path
import shutil

import pytest


SCRIPTS = Path(__file__).resolve().parents[1]


def module(name):
    spec = importlib.util.spec_from_file_location(name, SCRIPTS / (name + ".py"))
    result = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(result)
    return result


generator = module("generate_synthetic_corpus")
validator = module("verify_synthetic_corpus")
ROOT = generator.DEFAULT_ROOT


def test_committed_corpus_and_all_answer_pages():
    report = validator.verify(ROOT)
    assert report["text_pdfs"] == 12
    assert report["image_only_pdfs"] == 1
    assert report["verified_assets"] == 18


def test_generator_reproduces_every_committed_asset_byte_for_byte(tmp_path):
    generated = tmp_path / "regenerated"
    generator.generate(generated)
    validator.verify(generated)
    files = sorted(p.relative_to(ROOT) for p in ROOT.rglob("*") if p.suffix in {".pdf", ".json"})
    assert files == sorted(p.relative_to(generated) for p in generated.rglob("*") if p.suffix in {".pdf", ".json"})
    for path in files:
        assert (generated / path).read_bytes() == (ROOT / path).read_bytes(), path


@pytest.fixture
def corpus_copy(tmp_path):
    target = tmp_path / "corpus"
    shutil.copytree(ROOT, target)
    return target


def rewrite(path, data):
    path.write_text(json.dumps(data), encoding="utf-8")


def test_incorrect_answer_page_fails_semantic_check(corpus_copy):
    path = corpus_copy / "questions.json"
    data = json.loads(path.read_text())
    data["answerable"][0]["expected"][0]["page"] = 4
    rewrite(path, data)
    with pytest.raises(ValueError, match="Answer quote absent from cited page"):
        validator.verify(corpus_copy)


def test_scan_with_a_text_layer_is_not_accepted(corpus_copy):
    folder = corpus_copy / "tenant-a/line-01"
    file = folder / "scanned-vendor-note.pdf"
    generator.write_text_pdf(file, "Not a scan", generator.SCOPES[0], [
        ("Synthetic text", ["This page has extractable text and must not be accepted as an image-only scan."], None),
    ])
    manifest = json.loads((folder / "manifest.json").read_text())
    scan = next(doc for doc in manifest["documents"] if doc["file"] == file.name)
    import hashlib
    scan.update(size_bytes=file.stat().st_size, content_sha256=hashlib.sha256(file.read_bytes()).hexdigest())
    rewrite(folder / "manifest.json", manifest)
    with pytest.raises(ValueError, match="Scanned PDF must have no extractable text"):
        validator.verify(corpus_copy)


def test_manifest_cannot_point_outside_its_scope(corpus_copy):
    path = corpus_copy / "tenant-a/line-01/manifest.json"
    manifest = json.loads(path.read_text())
    manifest["documents"][0]["file"] = "../line-02/operating-manual.pdf"
    rewrite(path, manifest)
    with pytest.raises(ValueError, match="local basename"):
        validator.verify(corpus_copy)


def test_canary_negative_case_cannot_target_its_owner(corpus_copy):
    path = corpus_copy / "isolation-cases.json"
    data = json.loads(path.read_text())
    data["cases"][0]["context"] = data["cases"][0]["source_context"]
    rewrite(path, data)
    with pytest.raises(ValueError, match="Canary negative test uses its owning scope"):
        validator.verify(corpus_copy)


def test_incomplete_isolation_matrix_rejected(corpus_copy):
    path = corpus_copy / "isolation-cases.json"
    data = json.loads(path.read_text())
    data["cases"].pop()
    rewrite(path, data)
    with pytest.raises(ValueError, match="all six"):
        validator.verify(corpus_copy)
