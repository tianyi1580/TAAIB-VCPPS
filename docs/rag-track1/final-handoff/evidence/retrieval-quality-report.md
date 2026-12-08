# Retrieval quality on 20 document questions

Georgia Tech Team 6347 · run on 3 December 2026 · local stack · corpus in [ingestion-report.md](ingestion-report.md)

With the default settings, every one of the 20 answerable test questions finds the right document and page within the top 3 results. Out-of-scope questions are not filtered out by the score floor; they are refused one layer later, by Enforcement, before any answer is composed.

## Method

`services/rag-ingest/evaluate_retrieval.py` sends each question of `services/rag-ingest/fixtures/synthetic/questions.json` to ws-d `POST /rag/search` with the question's own tenant and vCPPS, `top_k=10`. ws-d searches only active, approved chunks of that vCPPS (score floor `RAG_MIN_SCORE` 0.35, the default). The script then scores the top 3, 5 and 10 hits at four score floors:

- **correct document and page**: one of the kept hits is the expected file and covers the expected page (20 answerable questions: 7 on line-01, 6 on line-02, 7 on line-03; 12 operating manual, 3 maintenance guide, 3 isolation marker, 2 changeover SOP);
- **empty for out of scope**: no hit is kept for an out-of-scope question (5 questions: other lines' isolation markers, a financial question, an unrelated sonar question).

Raw output: [raw/retrieval-eval.jsonl](raw/retrieval-eval.jsonl).

## Results

| Top k | Score floor | Correct document and page (of 20) | Empty for out of scope (of 5) | Largest returned chunk (tokens) |
|---|---|---|---|---|
| 3 | 0.35 | **20** | 0 | 95 |
| 3 | 0.50 | 20 | 1 | 95 |
| 3 | 0.65 | 20 | 2 | 95 |
| 3 | 0.80 | 6 | 2 | 75 |
| **5 (Workbench default)** | **0.35 (default)** | **20** | **0** | 95 |
| 5 | 0.50 | 20 | 1 | 95 |
| 5 | 0.65 | 20 | 2 | 95 |
| 5 | 0.80 | 6 | 2 | 75 |
| 10 | 0.35 | 20 | 0 | 95 |
| 10 | 0.50 | 20 | 1 | 95 |
| 10 | 0.65 | 20 | 2 | 95 |
| 10 | 0.80 | 6 | 2 | 75 |

## Reading the results

- **Recall.** With the default settings every answerable question finds the right document and page within the top 3. Raising the floor to 0.65 keeps 20 of 20; 0.80 drops to 6 of 20, so the floor should stay at or below 0.65 for this embedding model.
- **Out of scope.** The score floor alone does not reject out-of-scope questions: at 0.35 all five still return passages. Refusal happens in the answer path: Enforcement checks that the retrieved passages cover the question before an answer is composed. On 3 Dec the local Workbench withheld both out-of-scope questions asked ("unique scope-isolation marker for Cobalt Pouch Line" on line-01, and a dividend question for 2037) with `QUESTION_NOT_COVERED` and no cited evidence. In the 100-question run, all out-of-scope manual lookups were refused without a model call ([question-matrix-report.md](question-matrix-report.md)).
- **Scope.** Every search is filtered to the question's tenant, vCPPS, active status and approval. Cross-vCPPS leakage is tested separately ([isolation-and-failure-report.md](isolation-and-failure-report.md)).
- **Chunk size.** Returned chunks stay at or below 95 tokens, well inside the evidence budget.

## Limits

- Synthetic corpus: four short manuals per vCPPS (27 pages, 39 chunks in all). Scores and the 0.65 ceiling are not calibrated for real manuals; re-run this script after approved client documents are ingested.
- The scanned PDF on line-01 is not searchable without the optional OCR pass, so no question targets it.
