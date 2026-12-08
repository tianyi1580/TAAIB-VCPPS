# Known limitations, next steps and decision register

Georgia Tech Team 6347 · release `main` `954c7b3` · 7 December 2026

The Workbench runs in production with three of five sources: AAS, telemetry and Descriptive AI. Documents wait for an approved store, and ERP will not be connected. Until documents are on, 88 of the 100 questions on Tiemac's list are withheld with the reason shown. None of the open items below blocks the existing Intelligence screens.

## 1. Open items

| # | Limitation | Effect today | What closes it |
|---|---|---|---|
| 1 | **Document search is off in production.** ws-d runs with the `mock` repository; no knowledge database, Qdrant or embeddings service is deployed. | Questions that need manuals (14 of 100) are withheld; the four-source questions too | Approve the knowledge database (outside `vcpps`) and the two internal containers; make sure the complete document listing (`?strict=true`, in `main` since 26 Nov) is live on `api.tiemac.com`; ingest approved manuals; set `RAG_REPOSITORY=qdrant` |
| 2 | **ERP is not connected** (Tiemac, 4 Dec). The adapter is built and tested against synthetic contract fixtures only. | 74 of 100 questions are withheld with the gap "Selected source ERP is not bound to the deployed environment." | A binding-scoped ERP key and `deploymentCode`, if the decision changes; otherwise a product decision whether those questions should be answered without ERP |
| 3 | **Replay and ERP audit status live in service memory** for 24 hours. | A restart loses them; an old correlation ID returns 404 | Approve a store; the Mongo store is implemented (`TAAIB_WORKBENCH_AUDIT_STORE=mongo`, 90-day retention) |
| 4 | **No validated Descriptive AI model files.** | Anomaly and maintenance show "unavailable"; forecast shows "Runtime-trained baseline (unvalidated)" | Train on approved plant data with `scripts/train_descriptive_models.py`, review the backtests, mount the files at `/app/models/live/` |
| 5 | **Release label not set.** | `/intelligence/health` reports `unreleased` | Set `TAAIB_RELEASE_VERSION` on ws-a, ws-b and ws-c (their health endpoints) and `TAAIB_WORKBENCH_RELEASE_VERSION` on ws-b (Workbench status, default `seed-v1.0.0`); proposed `track1-v1.0.0` |
| 6 | **Platform smoke checklist not yet run.** Our account gets "Forbidden" from the platform's subscription check. | No screenshots of the deployed screens yet | A test account with access, or access for the team account; then run the checklist in [ACCEPTANCE_EVIDENCE.md](ACCEPTANCE_EVIDENCE.md) §3 |
| 7 | **The Documents tile reads READY while search returns 503**, because the ws-d health probe passes in `mock` mode. | Misleading tile; the answer itself is correctly withheld | Make the R readiness probe check the repository mode |
| 8 | **Policy Admin panel is read-refused.** No admin authorizer is bound. | Source policies cannot be viewed or edited in the UI | Tiemac decides which platform role administers Workbench policy; then bind it |
| 9 | **Approval and sign-off questions (such as Q099) are always withheld.** | By design: the Workbench cannot approve plant changes | A governed action plane, outside this evidence workbench |
| 10 | **Document coverage.** Tested on synthetic manuals; OCR for scanned PDFs is optional and not deployed; documents attached to individual module shells were not covered. | Retrieval scores are not calibrated for real manuals | Re-run `services/rag-ingest/evaluate_retrieval.py` on approved manuals; enable OCR if scanned manuals matter |
| 11 | **Squash merge.** `georgia-tech/production` history is not an ancestor of `main`. | Merging that branch again would re-apply old commits | Start new work from `main` |
| 12 | **Credential literals in existing platform compose files** (pre-existing, outside Track 1, unchanged by the merge), including the LLM token the root compose passes to ws-a and ws-c. | The extended secret scan reports 39 matches; the LLM token used by the Workbench is readable by anyone with repository access | Platform owner moves them to secret variables and rotates them |
| 13 | **Development toolchain advisories** (Vite, esbuild) need a major version upgrade. | None at runtime: they do not ship in the UI image | Schedule the upgrade separately |

## 2. Next steps

| Order | Step | Suggested owner | Size |
|---|---|---|---|
| 1 | Set the release label and redeploy | Marek | Minutes |
| 2 | Give a test account access and run the platform smoke checklist | Marek with a developer | 1 hour |
| 3 | Decide on the document store and containers; deploy them on the internal network | Tiemac platform | 1 to 2 days |
| 4 | Confirm the complete document listing is live on `api.tiemac.com`; Tenant Admins approve manuals for each vCPPS | Zayn; tenant admins | Hours |
| 5 | Ingest the approved manuals, turn on document search, re-run the retrieval evaluation | Next developer | 1 day |
| 6 | Switch replay to the approved store | Next developer | Hours |
| 7 | Train and mount validated model files | Data owner with a developer | Days |
| 8 | Fix the Documents tile readiness | Next developer | Hours |
| 9 | Decide how ERP questions are handled without ERP | Tiemac product owner | Decision |

Developer details for each step are in [DEVELOPER_NOTES.md](DEVELOPER_NOTES.md) and the repository runbook [OPERATIONS.md](https://gitlab.com/tiemac1/TAAIB-vCPPS/-/blob/954c7b34ad44692dcfd3665b9a3f43d5d2608da7/services/five-source-workbench/docs/OPERATIONS.md).

## 3. Decision register

### Decisions by Tiemac

| Date | Decision | Effect on the build |
|---|---|---|
| 7 Dec 2026 | MR !71 merged into `main` (squash) and deployed; Five-Source Workbench tab visible to all users; ws-b startup switches left unset; review notes kept in `main`; MR !14 closed (Marek) | Current production state |
| 4 Dec 2026 | ERP will not be connected; merge `georgia-tech/production` into `main` | E stays off; release through `main` |
| 23 Nov 2026 | Document AI-approval API live on `api.tiemac.com` (Zayn) | Live document source reads the approval; Workbench writes it back as the signed-in Tenant Admin |
| 16 Nov 2026 | A Tenant Admin approves documents for AI use; documents are captured by vCPPS ID from both AAS and ERP; the approve action should also be in the Workbench | No approval authority of our own; approve and withdraw in the Documents panel |
| 9 Nov 2026 | CI test jobs run untagged on shared runners, never on the server runners; keep CI minutes low (Marek) | Five test jobs, deploys only from `main` |
| 4 Nov 2026 | Close the gaps in the Descriptive AI and GRASP+RL pipelines so source D is accurate, not only bind it | Honest status labels, model trainer and input checks |
| 3 Nov 2026 | ws-c AgenticService is the seven-module path: extend its modules, keep `/agentic/*` unchanged; ws-b may call ws-c internally. No Qdrant, embeddings or ingest runs on the platform; Workbench data stays outside `vcpps`, database choice ours to report | Workbench runs through ws-c; storage proposed for review, not deployed |
| 31 Oct 2026 | Seed ports wrap the existing modules, never clone them; ws-a is the identity and context authority; ws-d serves document retrieval only; MongoDB cards are the record and Qdrant only an index; new databases or containers only after review | Architecture of §1 of the memo |
| 27 Oct 2026 | The Seed code set is used end to end (Dr. Treasure); uploaded documents live in the AAS (Marek) | Seed router, adapters, replay and Vue module all in the live path; documents listed from the AAS through vcpps-api |

### Values chosen by the team

| Setting | Value | Why |
|---|---|---|
| Embedding model | `BAAI/bge-small-en-v1.5`, 384 dimensions, pinned revision, run locally | Small, CPU-only, MIT licence; no document text leaves the platform for embedding |
| Retrieval | 5 results per search (1 to 20 allowed), score floor 0.35 | 20 of 20 test questions correct in the top 3; floor above 0.65 loses recall on this model |
| Evidence budget | 16,384 tokens, or 65,536 bytes without a tokenizer | Fits the LLM's 32,768-token context with room for the 4,096-token reply |
| Timeouts | LLM 120 s (root compose), ws-b to ws-c 240 s, gateway 300 s | A slow answer still returns instead of a gateway 504 |
| Replay retention | 24 hours in memory; 90 days with the Mongo store | No unapproved persistence |
| ERP callback attempts | 3 (1 to 5 allowed), only when not delivered | Avoid duplicate audit records |
| Descriptive AI freshness | 24 hours; stale runs flagged, optionally rejected | Old runs are visible as old |
| Chunking | By heading, page and position kept | Citations open the right page |
| OCR | Off by default | Needs its own 2.5 GB image and approval |
