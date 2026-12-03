# QA-3 & Stretch S2 Matrix Report (Handoff §3.1 #9)

**Owner:** Tianyi Ma | **Reconciled Commit:** `35342d7c47fbe63f31048c15c3c065f6ce140a2e` (`georgia-tech/production` `390cc2f` + `main` `ec61390` + Sprint 3 / final handoff reconciliation)  
**Evidence Scope:** Reproducible local HTTP service execution (`ws-b -> ws-c -> ws-d` + `ws-a` saved-run/telemetry contracts + stand-in LLM, plus November 12/19 local stack runs against Tiemac's Ministral 14B endpoint). Not a deployed production run (`Q-12` and `Q-07` remain open).

---

## 1. Executive Summary

| Matrix Mode | Script / Harness | Scope | Result | Waivers Used |
| --- | --- | --- | --- | --- |
| **100-Row Plan-Only (`QA-3`)** | `scripts/track1-review/run_director_matrix.py` | Actual `ws-c` `AgenticDirector.plan_sources()` vs `question_matrix_v2.json` | **`100 / 100` exact match** (`A` in `100/100`, `R` in `100%` expected) | **`0`** (`selection_waivers.json` empty) |
| **100-Row Seed Fixture Plan** | `services/five-source-workbench/scripts/run_question_matrix.py --mode fixture` | Vendored Seed regression baseline | **`100 / 100` pass** (`0` fail, `0` errors) | **`0`** |
| **100-Row HTTP Execute (`QA-3` + local `S2`)** | `scripts/track1-review/run_full_matrix_execute.py` | Real `ws-b -> ws-c -> ws-d` HTTP path (`TAAIB_ERP_ENABLED=false`) | **`100 / 100` contract assertions pass** (`19` cited answers, `81` `0`-LLM refusals, `200`/`403` replay) | **`0`** |
| **74-Row Pre-`Q-07` Simulated ERP Check** | `run_full_matrix_execute.py --include-seed-erp-sim` | Test-only Seed `DeterministicSourceAdapter` (`realityClass=SIMULATED`, `fixture=True`) | **`74 / 74` `E`-selected rows exercised** (`Q010` answered across `A,D,E,T`; `Q099` still refused on authority) | Test-only (`Q-07` pending) |
| **10-Stage Demo & Contract-1.1 ERP Rehearsal** | `scripts/track1-review/run_nov19_demo_rehearsal.py` | `Q065, Q001, Q066, Q006, Q008, Q011, Q037, Q093, Q010, Q099` + `Source5Adapter` (`23bc095`) fixture | **`10 / 10` passed** (`Q010` answered with `rag-audit` + `usage` callbacks under `correlationId` when `Source5Adapter` bound) | Test-only (`Q-07` pending) |
| **100-Row Local Stack + Live Tiemac LLM (12 Nov)** | Local Docker stack (`9be8263`) | Synthetic corpus + Tiemac `ministral-chat` endpoint | **`100 / 100` source plans match**; `12` cited answers, `74` withheld on unbound `E`, `14` withheld/unanswered under 16 KB / 512-token pre-`5a9071c` limits | Documented in §4 |

---

## 2. Representative & Demo Questions (`5a9071c` HTTP Verification)

Covers all five Handoff §9 / client-plan §3.2 representative rows (**Q001, Q006, Q093, Q010, Q099**) plus the Tech Demo sequence (**Q065, Q066, Q008, Q011, Q037**):

| ID | Pattern | Expected Sources | Selected (`ws-c`) | Evidence Returned | HTTP Execute Outcome (`E` Unbound) | LLM Calls | Citations / Gap Codes | Replay (`tenant-a` / `tenant-b`) |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| **Q065** | Context spine | `A` | `A` | `A` | `answered` | `1` | `1` citation (tenant, vCPPS, context spine) | `200 / 403` |
| **Q001** | Manual lookup (Handoff #1) | `A, R` | `A, R` | `A, R` | `answered` | `1` | `2` citations; clickable PDF `#page=1` | `200 / 403` |
| **Q066** | Manual threshold | `A, R` | `A, R` | `A, R` | `answered` | `1` | `2` citations; clickable PDF `#page=4` | `200 / 403` |
| **Q006** | Current state (Handoff #2) | `A, T` | `A, T` | `A, T` | `answered` | `1` | `2` citations (`A` + saved Step 7 telemetry window) | `200 / 403` |
| **Q008** | Failure symptoms | `A, T, D` | `A, T, D` | `A, D, T` | `answered` | `1` | `3` citations; `D` carries `provenance_modes` & `freshness_status` | `200 / 403` |
| **Q011** | Throughput diagnosis | `A, T, D` | `A, T, D` | `A, D, T` | `answered` | `1` | `3` citations; `8/8` answered on live Tiemac LLM too | `200 / 403` |
| **Q037** | Limiting constraint | `A, T, D, R` | `A, T, D, R` | `A, D, R, T` | `answered` | `1` | `4` citations across all 4 sources; `0` `EVIDENCE_BUDGET_LIMIT` gaps | `200 / 403` |
| **Q093** | Root-cause sources (Handoff #3) | `A, T, D, R` | `A, T, D, R` | `A, D, R, T` | `answered` | `1` | `4` citations across `A+T+D+R`; `0` `QUESTION_NOT_COVERED` blocks | `200 / 403` |
| **Q010** | Business commitments (Handoff #4) | `A, T, D, E` | `A, T, D, E` | `A, D, T` | `no_evidence` *(answered in contract-1.1 ERP fixture)* | `0` | `REQUIRED_EVIDENCE_MISSING`, `SOURCE_UNAVAILABLE` (`E` unbound) | `200 / 403` |
| **Q099** | Execution sign-off (Handoff #5) | `A, T, D, R, E` | `A, T, D, R, E` | `A, D, T` | `no_evidence` *(always withheld)* | `0` | `PLANT_AUTHORITY_NOT_BOUND`, `REQUIRED_EVIDENCE_MISSING`, `R_NO_MATCH`, `SOURCE_UNAVAILABLE` | `200 / 403` |

---

## 3. Verified Global Invariants Across All 100 Rows

1. **Deterministic Source Planning (`100/100`):** Ordered semantic rules and word-boundary regexes in `AgenticDirector.plan_sources` (fixing substring collisions such as `commit` inside `commitments`) match `question_matrix_v2.json` on all 100 rows without question-ID lookups or waivers.
2. **Zero Hallucinated Refusals (`81/81` with `0` LLM calls):** Every question requiring unbound Source `E` (`74` rows), unbound plant sign-off authority (`Q099`), or unindexed out-of-scope manuals refuses before `StoryGame` invokes the LLM (`llm_calls == 0`), emitting explicit gap codes and safe operator next steps.
3. **Strict Post-Answer Citation Subset (`19/19`):** Every `[n]` citation in all 19 answered rows maps to a permitted, scope-verified evidence envelope retained under the answer's `correlation_id`.
4. **Cross-Tenant Replay & Canary Isolation:** Replaying any canonical `correlation_id` as an authorized member of `tenant-a` returns `HTTP 200` with identical plan, evidence, and answer; replaying as `tenant-b` returns `HTTP 403 CONTEXT_UNAUTHORIZED`; asking `line-01`'s canary question under `line-02` returns `0` `line-01` passages and `0` LLM calls.

---

## 4. Waivers & Known Deviations (`client-plan.md` §3.3 / `Q-08`)

- **Source-selection waivers (`scripts/track1-review/selection_waivers.json`):** **`0` active waivers** (`100/100` exact match).
- **Live ERP execution (`Q-07`):** `74` of the `100` client questions require Source `E`. Until Tiemac issues the binding-scoped `X-API-Key` and `deploymentCode`, runtime services keep `TAAIB_ERP_ENABLED=false` and withhold those `74` rows by design (`SOURCE_UNAVAILABLE`). Contract-1.1 `Source5Adapter` (`23bc095`) and Seed simulator runs remain explicitly marked synthetic/simulated.
- **Stand-in vs. Live LLM Behaviour:** The automated CI/HTTP harness uses a deterministic citation-preserving stand-in generator so CI never depends on external GPU availability. Against the live Tiemac Ministral 14B endpoint (`32,768`-token context window, `MISTRAL_MAX_TOKENS=4096`), Booster compacts multi-source `A+T+D+R(+E)` packets under `16,384` tokens / `65,536` UTF-8 bytes and StoryGame composes complete per-sentence cited answers within the `4,096`-token reply budget; when the Tiemac LLM returns HTTP 503 or proxy error text (`LLMProxyError`), `StoryGame` falls back cleanly to extractive quoted passages (`LLM_UNAVAILABLE`).

---

## 5. Post-Deploy Live Execution Command (`DEP-01` / Stretch `S2`)

Once `DEP-01` and `Q-07` are active on an approved target environment, run the exact same harness against the gateway without code changes:

```sh
WORKBENCH_REVIEW_TOKEN="<authorized-bearer-or-cookie>" \
python3 scripts/track1-review/run_full_matrix_execute.py \
  --mode http \
  --base-url https://intelligence.tiemac.com \
  --api-prefix /intelligence/api/rag/workbench \
  --token-env WORKBENCH_REVIEW_TOKEN \
  --out-dir reports/live-qa3-matrix
```
