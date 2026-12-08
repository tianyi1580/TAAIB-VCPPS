# Known limitations, next steps and decision register

Georgia Tech Team 6347 · release `main` `954c7b3`, running as `adfca2b` · updated 8 December 2026

The Workbench runs in production with three of five sources: AAS, telemetry and Descriptive AI. Documents wait for an approved store, and ERP will not be connected. Until documents are on, 88 of the 100 questions on Tiemac's list are withheld with the reason shown. None of the open items below blocks the existing Intelligence screens.

## 1. Open items

| # | Limitation | Effect today | What closes it |
|---|---|---|---|
| 1 | **Document search is off in production.** ws-d runs with the `mock` repository; no knowledge database, Qdrant or embeddings service is deployed. | Questions that need manuals (14 of 100) are withheld; the four-source questions too | Approve the knowledge database (outside `vcpps`) and the two internal containers; make sure the complete document listing (`?strict=true`, in `main` since 26 Nov) is live on `api.tiemac.com`; ingest approved manuals; set `RAG_REPOSITORY=qdrant` |
| 2 | **ERP is not connected** (Tiemac, 4 Dec). The adapter is built and tested against synthetic contract fixtures only. | 74 of 100 questions are withheld with the gap "Selected source ERP is not bound to the deployed environment." | A binding-scoped ERP key and `deploymentCode`, if the decision changes; otherwise a product decision whether those questions should be answered without ERP |
| 3 | **Replay and ERP audit status live in service memory** for 24 hours. | A restart loses them; an old correlation ID returns 404 | Approve a store; the Mongo store is implemented (`TAAIB_WORKBENCH_AUDIT_STORE=mongo`, 90-day retention) |
| 4 | **No validated Descriptive AI model files.** | Anomaly and maintenance show "unavailable"; forecast shows "Runtime-trained baseline (unvalidated)" | Train on approved plant data with `scripts/train_descriptive_models.py`, review the backtests, mount the files at `/app/models/live/` |
| 5 | **Platform smoke checklist not yet run.** Our first account was refused by the platform's subscription check: platform accounts must be created on client.tiemac.com and approved by Tiemac. A team account was approved on 8 Dec. | No screenshots of the deployed screens yet. Until then, the same release can be run locally with the platform's settings for ws-b, ws-c and ws-d-rag (`./local.sh up --production-settings`, see [local-env/README.md](local-env/README.md#two-modes)); on 8 Dec it gave the expected results Run the checklist with the approved account in [ACCEPTANCE_EVIDENCE.md](ACCEPTANCE_EVIDENCE.md) §3 |
| 6 | **The Documents tile reads READY while search returns 503**, because the ws-d health probe passes in `mock` mode. | Misleading tile; the answer itself is correctly withheld | Make the R readiness probe check the repository mode |
| 7 | **Policy Admin panel is read-refused.** No admin authorizer is bound. | Source policies cannot be viewed or edited in the UI | Tiemac decides which platform role administers Workbench policy; then bind it |
| 8 | **Approval and sign-off questions (such as Q099) are always withheld.** | By design: the Workbench cannot approve plant changes | A governed action plane, outside this evidence workbench |
| 9 | **Document coverage.** Tested on synthetic manuals; OCR for scanned PDFs is optional and not deployed; documents attached to individual module shells were not covered. | Retrieval scores are not calibrated for real manuals | Re-run `services/rag-ingest/evaluate_retrieval.py` on approved manuals; enable OCR if scanned manuals matter |
| 10 | **Squash merge.** `georgia-tech/production` history is not an ancestor of `main`. | Merging that branch again would re-apply old commits | Start new work from `main` |
| 11 | **Credential literals in existing platform compose files** (pre-existing, outside Track 1, unchanged by the merge), including the LLM token the root compose passes to ws-a and ws-c. | The extended secret scan reports 39 matches; the LLM token used by the Workbench is readable by anyone with repository access | Platform owner moves them to secret variables and rotates them |
| 12 | **The model declines questions the evidence does not plainly answer, and the decline is labelled as a document miss.** The answer prompt lets the LLM reply `NOT_COVERED` when no evidence relates to the question; the Workbench then withholds the answer after 2 to 3 seconds with the gap `R_NO_MATCH` and "upload or approve the relevant document", even when documents were not selected (`_not_covered_answer` in `backend/app/rag/agentic_storygame.py`). The model uses that reply when the question assumes something the evidence contradicts: with the same evidence, *Why is throughput down…?* (Q011) was declined in 5 of 8 direct calls when Descriptive AI reported a stable trend, and in 0 of 8 when it reported a decreasing one. Sampling is random, so the same question can be answered on the next try. The model also sometimes appends a bare `NOT_COVERED` line to a real answer, which stays in the text (only `[NOT_COVERED]` is removed). | On 8 Dec on the local stack: Q011 withheld in about 1 of 4 Workbench runs, Q012 1 of 4, Q008 2 of 4. On the platform, Q011 will be withheld often whenever throughput is not actually down, with a misleading R gap | Give the declined case its own gap code without a source; tell the model to say so, with citations, when the evidence contradicts the question instead of replying `NOT_COVERED`; strip a trailing bare `NOT_COVERED` line |
| 13 | **Development toolchain advisories** (Vite, esbuild) need a major version upgrade. | None at runtime: they do not ship in the UI image | Schedule the upgrade separately |

## 2. Next steps

| Order | Step | Suggested owner | Size |
|---|---|---|---|
| 1 | Run the platform smoke checklist with an approved account | Team or Tiemac developer | 1 hour |
| 2 | Decide on the document store and containers; deploy them on the internal network | Tiemac platform | 1 to 2 days |
| 3 | Confirm the complete document listing is live on `api.tiemac.com`; Tenant Admins approve manuals for each vCPPS | Zayn; tenant admins | Hours |
| 4 | Ingest the approved manuals, turn on document search, re-run the retrieval evaluation | Next developer | 1 day |
| 5 | Switch replay to the approved store | Next developer | Hours |
| 6 | Train and mount validated model files | Data owner with a developer | Days |
| 7 | Fix the Documents tile readiness | Next developer | Hours |
| 8 | Decide how ERP questions are handled without ERP | Tiemac product owner | Decision |
| 9 | Separate the model's "not covered" reply from document misses and handle questions whose premise the evidence contradicts (limitation 12) | Next developer | Hours |

Developer details for each step are in [DEVELOPER_NOTES.md](DEVELOPER_NOTES.md) and the repository runbook [OPERATIONS.md](https://gitlab.com/tiemac1/TAAIB-vCPPS/-/blob/954c7b34ad44692dcfd3665b9a3f43d5d2608da7/services/five-source-workbench/docs/OPERATIONS.md).

## 3. Decision register

### Decisions by Tiemac

| Date | Decision | Effect on the build |
|---|---|---|
| 8 Dec 2026 | Release label set at every deploy (`track1-<UTC commit date>-<short commit>`, can be pinned in the server `.env`); the gateway resolves ws-a, ws-b and ws-c at request time and is checked after each deploy (MR !73 and !74, Marek). Platform UI access is through accounts created on client.tiemac.com and approved by Tiemac | `/intelligence/health` names the deployed commit; no stale gateway routes after a redeploy |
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
