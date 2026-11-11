# Review package before integration reaches `main`

Team 6347, 8 November 2026. Tiemac asked for four items before integration is merged (clarification of 31 October). The Workbench integration is on `georgia-tech/production` at `2d2bffd`, not on `main`.

**How this was produced.** Local stack built from `georgia-tech/production` `2d2bffd`: the real gateway, Vue UI and ws-a, ws-b, ws-c and ws-d images, with production-like identity settings (`TRUST_GATEWAY_IDENTITY_HEADERS` on ws-a, workbench identity checks on). Everything else is synthetic or a local stand-in: one demo operator of a synthetic tenant, a stand-in for vcpps-api and the subscription check, synthetic vCPPS documents built from `backend/demo_data`, 7 days of synthetic telemetry in the `sensor_telemetry` layout, and the synthetic document corpus in local MongoDB, Qdrant and embeddings. The only outside call is the Tiemac LLM endpoint, with synthetic content and TLS verification on. **This is not deployment evidence.**

## 1. Revised data-flow diagram

[diagram/TAAIB_Intelligence_Data_Flow_2026-11-08.drawio](diagram/TAAIB_Intelligence_Data_Flow_2026-11-08.drawio) (PNG and PDF alongside). Solid lines are deployed, dashed green lines are planned or not yet deployed. Changes since 3 November: the Workbench runs through the existing Agentic path on ws-c (ws-b is a facade that checks identity and vCPPS access and forwards on internal routes), T is bound through ws-a's saved Step 7 window, D and E are not bound, and replay is held in memory on ws-c.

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

## 4. Regression

**Legacy routes (W-05 golden responses):** `/rag/query` and `/agentic/explain|recommend|draft-logic`, 12 of 12 match on `2d2bffd`. The harness failed before comparing anything, because ws-c now imports the Workbench package at start-up; `scripts/track1-regression/run.py` now puts that package on the path (`c9e2e75`).

**Representative matrix questions** (`question_matrix_v2.json`), executed through the Workbench:

| ID | Question | Expected sources | Selected | Outcome |
|---|---|---|---|---|
| Q001 | Startup procedure | A, R | A, R | Answered, cited |
| Q002 | Lockout/check steps before resetting the motor drive | A, R | A, R | Answered, cited |
| Q004 | Operating limits for the current equipment module | A, R | A, R | Answered, cited |
| Q066 | Alarm threshold in the equipment manual | A, R | A, R | Answered, cited |
| Q006 | What is happening right now on the selected line | A, T | A, T | Answered from the saved telemetry window, 7 cited records |
| Q010 | Business commitments at risk | A, T, D, E | A, T, D, E | Withheld: D and E `ADAPTER_NOT_BOUND`, required evidence missing |
| Q093 | Sources for a root-cause question | A, T, D, R | A, T, D, R | Withheld: D `ADAPTER_NOT_BOUND` |
| Q099 | Can this recommendation be approved for execution | A, T, D, R, E | all five | Withheld: D and E not bound, plant authority not bound |

Source selection matched the matrix for all eight. Q010, Q093 and Q099 decline with explicit gaps rather than answering without D and E, which is the intended behaviour until those sources are bound.

## 5. Gate

| Gate | Status |
|---|---|
| No parallel Agentic path | Holds: Workbench stages run in the existing `AgenticService` modules on ws-c; the Seed execution loop is not used in production |
| No replacement RAG | Holds: ws-d serves document retrieval; the legacy `/rag/query` contract is unchanged (golden responses match) |
| No cross-vCPPS leakage | Holds in the checks above; no automated isolation suite yet |
| No unapproved persistence | Holds: replay is in memory only (24 h); no database, collection or index was added |

## 6. Not covered

- D (Descriptive AI + GRASP) and E (ERP) are not bound. D has open gaps in its pipelines, under audit; E waits for the runtime key.
- Replay by another tenant was not run locally (one demo identity); the code rechecks current membership on replay.
- Durable replay, deployment through CI from `main`, and real documents and telemetry. The CI file on `georgia-tech/production` failed to parse until 8 November (`f152294`); the test jobs first ran on 11 November, after this package was produced, and pass on the branch since `c82bd9e`.
- Answer quality beyond citation validity: citations are checked against the released evidence, not every free-text claim.
