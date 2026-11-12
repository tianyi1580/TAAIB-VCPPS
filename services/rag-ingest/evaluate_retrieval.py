"""Score the committed synthetic corpus against a running private ws-d endpoint."""
import argparse
import json
from pathlib import Path
from urllib.request import Request, urlopen


def evaluate(url, corpus):
    samples = []
    for group in ("answerable", "out_of_scope"):
        for case in corpus[group]:
            body = {key: case[key] for key in ("context", "query")}
            request = Request(url.rstrip("/") + "/rag/search", json.dumps(dict(body, top_k=10)).encode(),
                              {"Content-Type": "application/json"})
            with urlopen(request, timeout=30) as response:
                result = json.load(response)
            if result["searched_scope"]["approved_documents"] == 0:
                raise ValueError(f"No approved fixtures in scope for {case['id']}")
            samples.append((case, result["results"]))
    for k in (3, 5, 10):
        for floor in (0.35, 0.5, 0.65, 0.8):
            matches = abstentions = 0
            sizes = []
            for case, hits in samples:
                cards = [h["card"] for h in hits[:k] if h["score"] >= floor]
                sizes.extend(card["token_count"] for card in cards)
                if "expected" in case:
                    matches += any(card["filename"] == expected["filename"] and
                                   any(loc["page"] == expected["page"] for loc in card["locations"])
                                   for card in cards for expected in case["expected"])
                else:
                    abstentions += not cards
            print(json.dumps(dict(top_k=k, min_score=floor, correct_document_page=matches,
                                  empty_out_of_scope=abstentions, max_returned_chunk_tokens=max(sizes, default=0))))


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description="Start ws-d with RAG_MIN_SCORE=0.35 or lower before comparing thresholds.")
    parser.add_argument("--ws-d", required=True)
    corpus = Path(__file__).parent / "fixtures/synthetic/questions.json"
    evaluate(parser.parse_args().ws_d, json.loads(corpus.read_text()))
