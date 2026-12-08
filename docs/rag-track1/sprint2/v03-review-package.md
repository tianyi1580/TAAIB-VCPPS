# Review package before integration reaches `main`

Team 6347, 8 November 2026 (updated 11 November 2026 against `georgia-tech/production` `9ebb3f2` and `feature/tianyi-sprint3-hardening-qa`). Tiemac asked for four items before integration is merged (clarification of 31 October). The Workbench integration is on `georgia-tech/production` at `9ebb3f2`, not on `main`.

**How this was produced.** Initial 8 Nov run built from `georgia-tech/production` `2d2bffd`, reconciled on 11 Nov against `9ebb3f2` + `feature/tianyi-sprint3-hardening-qa`: the real gateway, Vue UI and ws-a, ws-b, ws-c and ws-d services, with production-like identity settings (`TRUST_GATEWAY_IDENTITY_HEADERS` on ws-a, workbench identity checks on). Everything else is synthetic or a local stand-in: synthetic tenant operators, a stand-in for vcpps-api and the subscription check, synthetic vCPPS documents built from `backend/demo_data`, synthetic telemetry in the `sensor_telemetry` layout, and the synthetic document corpus in local MongoDB, Qdrant and embeddings (or deterministic in-process HTTP stand-ins for automated CI/review verification). **This is not deployment evidence.**

## 1. Revised data-flow diagram

[diagram/TAAIB_Intelligence_Data_Flow_2026-11-08.drawio](diagram/TAAIB_Intelligence_Data_Flow_2026-11-08.drawio) (PNG and PDF alongside). Solid lines are deployed, dashed green lines are planned or not yet deployed. Changes since 3 November: the Workbench runs through the existing Agentic path on ws-c (ws-b is a facade that checks identity and vCPPS access and forwards on internal routes), T is bound through ws-a's saved Step 7 window, **D is now bound on `9ebb3f2`** through `SavedRunDescriptiveAdapter` (`GET /internal/workbench/runs/{run_id}/context` and `GET /api/dashboard?evidenceOnly=true` with `DG-02` honest provenance and freshness attribution), E remains unbound in runtime services pending `Q-07`, and replay is held in memory on ws-c.

## 2. Baseline map

[baseline-map.md](baseline-map.md), confirmed with Tiemac and Marek on 3 November. Documented gaps for review are in its §5.

## 3. Evidence and replay example

Q001 on Synthetic Line 01, correlation ID `d8a89747-9375-470d-b75b-a4978a1dd51d` (full record in [v03-evidence-2026-11-08.json](v03-evidence-2026-11-08.json)):

- Plan: intent `manual_lookup`, Director selected A and R; T, D and E skipped with reason codes.
- Trace: A `describe_context` success, R `search` success.
- Answer: outcome `answered`, prompt version `grounded-answer-v1`, citing the startup page of the line's operating manual; no gaps.
- Replay of the same correlation ID: HTTP 200, the same question and answer text. An unknown correlation ID: HTTP 404.

| Isolation check | Result |
|---|---|
| Same question on Synthetic Line 02 (same tenant) | Answered from Line 02's manual only (its own checklist code; none of Line 01's) |
| Same question on a vCPPS of another tenant | HTTP 403 `CONTEXT_UNAUTHORIZED`, before any source call |
| Replay of correlation ID as own tenant vs another tenant (`11 Nov` HTTP check) | HTTP 200 own tenant (retaining original question and answer); HTTP 403 cross-tenant |

## 4. Regression

**Legacy routes (W-05 golden responses):** `/rag/query` and `/agentic/explain|recommend|draft-logic`, 12 of 12 match on `9ebb3f2` and `feature/tianyi-sprint3-hardening-qa` (`scripts/track1-regression/run.py`, now also enforced in `.gitlab-ci.yml`).

**Representative matrix questions** (`question_matrix_v2.json`), executed through the HTTP Workbench (`9ebb3f2` + `feature/tianyi-sprint3-hardening-qa`):

| ID | Question | Expected sources | Selected | Outcome (`9ebb3f2` + Sprint 3 hardening) |
|---|---|---|---|---|
| Q001 | Startup procedure | A, R | A, R | Answered, cited (clickable PDF page URI `#page=1`) |
| Q002 | Lockout/check steps before resetting the motor drive | A, R | A, R | Answered, cited |
| Q004 | Operating limits for the current equipment module | A, R | A, R | Answered, cited |
| Q066 | Alarm threshold in the equipment manual | A, R | A, R | Answered, cited |
| Q006 | What is happening right now on the selected line | A, T | A, T | Answered from the saved telemetry window, cited |
| Q008 | Is the selected asset showing symptoms of impending failure | A, T, D | A, T, D | **Answered, cited** across A, T and D with explicit `provenance_modes` (`validated_model_artifact` / `runtime_trained_baseline`) and `freshness_status` |
| Q093 | Sources for a root-cause question | A, T, D, R | A, T, D, R | **Answered, cited** across A, T, D and R (`4` citations) with `D` provenance |
| Q010 | Business commitments at risk | A, T, D, E | A, T, D, E | Live-bound runtime: withheld with `0` LLM calls because E is `SOURCE_UNAVAILABLE` (`A, T, D` retrieved cleanly). Pre-`Q-07` test-only Seed simulator check (`--include-seed-erp-sim`): answered across `A, D, E, T` explicitly stamped `realityClass=SIMULATED` (`fixture=true`) |
| Q099 | Can this recommendation be approved for execution | A, T, D, R, E | all five | Withheld with `0` LLM calls: `PLANT_AUTHORITY_NOT_BOUND` and E not bound |

Full 100-row HTTP plan + execute (`scripts/track1-review/run_full_matrix_execute.py`): `100/100` plan agreement (`0` waivers needed), `100/100` execute contract assertions passed (`17` grounded cited answers on `A/T/D/R`, `83` truthful gap refusals with `0` LLM calls on every refusal), and `200`/`403` replay isolation across all canonical rows.

## 5. Gate

| Gate | Status |
|---|---|
| No parallel Agentic path | Holds: Workbench stages run in the existing `AgenticService` modules on ws-c; the Seed execution loop is not used in production |
| No replacement RAG | Holds: ws-d serves document retrieval; the legacy `/rag/query` contract is unchanged (golden responses match) |
| No cross-vCPPS leakage | Holds in the checks above plus automated HTTP isolation/replay checks (`6/6` cross-scope refusals, `403` cross-tenant replay) |
| No unapproved persistence | Holds: replay is in memory only (24 h); no database, collection or index was added |

## 6. Not covered

- E (ERP) is not bound in runtime services pending the `Q-07` runtime key and `deploymentCode` (any simulated `E` check is test-only and stamped `realityClass=SIMULATED`).
- Legacy `/rag/query` hardening (`L-01`) and durable MongoDB replay persistence (`EV-01`, pending `Q-16` database review) remain open before `DEP-01` production deployment.
- Live deployment through CI from `main`, live WebServerVM `/app/models/live/` inspection (`Q-18`), and real client documents and telemetry. `.gitlab-ci.yml` parses and passes all five jobs on `georgia-tech/production` since 11 November (`c82bd9e`, `9ebb3f2`), with `W-05`, `ws-b`, Director matrix, `DG-03` contracts, and five-source E2E gates added on `feature/tianyi-sprint3-hardening-qa`.
- Answer quality beyond citation validity: citations are checked against the released evidence, not every free-text claim.
