# Your 100-question list: source selection and execution

Georgia Tech Team 6347 · runs between 12 Nov and 6 Dec 2026 · code of the release branch · synthetic data

For all 100 questions in Tiemac's validation list (`question_matrix_v2.json`), the existing ws-c Director selects exactly the expected sources, with no waivers. Executed end to end with ERP off, 19 questions are answered with citations and 81 are refused with an explicit reason and no model call; 74 of those 81 need ERP. In production, where documents are also off, 12 of the 100 can be answered.

## Runs

| Run | Script | What it checks | Result |
|---|---|---|---|
| Source selection, 100 questions | `scripts/track1-review/run_director_matrix.py` (runs in CI) | The actual ws-c `AgenticDirector.plan_sources()` against the expected sources of each question | **100 of 100** exact; 0 waivers (`scripts/track1-review/selection_waivers.json` is empty) |
| Seed baseline, 100 questions | `services/five-source-workbench/scripts/run_question_matrix.py --mode fixture` | The Seed's own regression baseline | 100 of 100 |
| Execution, 100 questions | `scripts/track1-review/run_full_matrix_execute.py` | Real ws-b → ws-c → ws-d HTTP path, ERP off, stand-in LLM | 100 of 100 contracts hold: **19 answered with citations, 81 refused with no model call**; replay 200 for the owner, 403 for another tenant |
| Simulated ERP, 74 questions | Same script with `--include-seed-erp-sim` | The 74 ERP questions with the Seed's labelled ERP simulator | All 74 exercised; Q010 answered from A, T, D and simulated E; Q099 still refused on authority. Test-only |
| Local stack with Tiemac's LLM (12 Nov) | Local Docker stack | Same 100 questions, synthetic plant, real LLM | 100 of 100 source plans match; 12 answered, 74 withheld for ERP, 14 withheld under the evidence limits in force then (raised on 3 Dec) |
| Production settings (6 Dec) | Local stack with only the environment the root compose gives | Which questions can be answered with documents and ERP off | **12 answerable** (A, T, D only), 14 need documents, 74 need ERP |

## Representative questions

| ID | Question | Expected sources | Outcome, ERP off | Model calls |
|---|---|---|---|---|
| Q001 | What is the correct startup procedure for the selected packaging line? | A, R | Answered; citation opens the PDF at page 1 | 1 |
| Q006 | What is happening right now on the selected line? | A, T | Answered; telemetry of the saved run's window | 1 |
| Q011 | Why is throughput down on this vCPPS compared with the prior window? | A, T, D | Answered; D carries provenance and freshness | 1 |
| Q037 | Which constraint is limiting the selected vCPPS most strongly? | A, T, D, R | Answered with citations from all four sources | 1 |
| Q093 | What sources should be used for a root-cause question? | A, T, D, R | Answered with citations from all four sources | 1 |
| Q010 | Is current plant operation putting business commitments at risk? | A, T, D, E | Withheld: `SOURCE_UNAVAILABLE` for E, `REQUIRED_EVIDENCE_MISSING` | 0 |
| Q099 | Can this AI recommendation be approved for execution? | A, T, D, R, E | Always withheld: `PLANT_AUTHORITY_NOT_BOUND`, E unavailable | 0 |

## What holds across all 100

1. **Source selection is rule-based and reproducible.** Ordered rules with word boundaries (so "commit" does not match inside "commitments"); no lookup of question IDs or expected answers.
2. **No answer without evidence.** Every question that needs ERP, plant sign-off authority or a manual that is not indexed is refused before the model is called.
3. **Every citation is backed.** Each `[n]` in the 19 answers maps to a permitted, scope-checked evidence item kept under the answer's correlation ID.
4. **Replay is scoped.** The owner's tenant gets the stored record (200); another tenant gets 403.

## Limits

- The automated execution run uses a stand-in LLM so that CI does not depend on the GPU endpoint; the local-stack runs used Tiemac's endpoint.
- No run has been made against the deployed platform yet. When an account is available, the same script runs against it without code changes:

```sh
WORKBENCH_REVIEW_TOKEN="<session token from the approved sign-in flow>" \
python3 scripts/track1-review/run_full_matrix_execute.py \
  --base-url https://intelligence.tiemac.com --api-prefix /intelligence/api/rag/workbench \
  --token-env WORKBENCH_REVIEW_TOKEN \
  --tenant-id <tenant> --vcpps-id <vcpps> --run-id <saved run> --out-dir reports/live-matrix
```
