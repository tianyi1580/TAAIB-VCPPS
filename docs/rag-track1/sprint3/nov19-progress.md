# Track 1 progress, week of 17 November 2026

Georgia Tech Team 6347 · Branch `georgia-tech/production` at `1bc1aff` (19 Nov) · `main` merged on 16, 17 and 19 Nov

## 1. Delivered since the 12 November check-in

| Deliverable | Who | State |
|---|---|---|
| **Document approval for AI use**, per your 16 Nov answer. Zayn's approval API is merged into our branch. Each document record now keeps where it was uploaded (vCPPS or ERP), who approved it, the approver's role and where the approval was recorded. The Workbench Documents list shows this. | Bohan | On the branch |
| **Approval follows the platform.** Every document sync takes the Tenant Admin's decision from the document API: approved by an Admin → searchable; withdrawn → out of search at the next sync, also for files that did not change. Unapproved documents are never searchable. | Bohan | On the branch (19 Nov) |
| **Scanned manuals.** Optional OCR in the document pipeline, run locally (no data leaves the host), off by default. A scanned PDF is indexed with page and position and marked "OCR text" in the Documents list. | Bohan | On the branch |
| **Legacy `/rag/query` checks vCPPS access** against the host session; failures return no made-up evidence. | Niki | On the branch |
| **Evidence isolation check** across query and replay: no evidence from another tenant or vCPPS. | Niki | On the branch |
| **Language model errors.** The Workbench now treats an error reply from the LLM proxy as "model unavailable" and falls back to quoting the cited passages. Thank you, Marek, for raising the reply limit to 4,096 tokens and returning HTTP 503 on errors. | Bohan; Marek | On the branch; Marek's change on `main` |
| **Test manuals on the live AAS**, at your request: three for Tire_Line_100312 (operating manual, curing press changeover SOP, maintenance guide) and four for the combined cycle power plant (fuel switching SOP, boiler feedwater pumps, fire and gas / ESD response, HRSG and steam cycle guide), written from each line's AAS structure and marked as test content. The plant's existing documents are unchanged. All await a Tenant Admin's approval. | Bohan | Uploaded 19 Nov |
| **Keyboard use of the Workbench evidence view** (focus visible, expand and replay by keyboard). | Bohan | On the branch |

## 2. Plan to the end of Sprint 3 (24 November)

| Task | Who | Depends on |
|---|---|---|
| Live document source from vcpps-api, with the approval fields | Usman, Bohan | Review of Usman's small change to `vcpps-api/server.js` (complete listing flag) |
| Approve action in the Workbench Documents panel: shown to Admins only, written back through the document API as the signed-in user, recorded in the audit trail | Bohan, Tianyi | — |
| Isolation and leakage suite; ERP failure cases; smoke checklist | Niki | — |
| Review package: data-flow diagram, baseline map, evidence and replay example, regression results | Bohan | — |
| Handoff package: runbook (ingest, approve, re-index, roll back) and rollback checklist | Bohan leads, all | — |
| 100-question run on a deployed stack | Tianyi | A deployed environment (see 3) |

The handoff week (25 November - 1 December) delivers the package in the client plan, section 3.

## 3. What we need from Tiemac

| Item | Why |
|---|---|
| **The LLM endpoint returned HTTP 503 on every request when we checked between 04:08 and 04:37 UTC on 19 November**, after the reply-limit change of 18 November (Spark job failure, `InvalidClassException` on the executor). Could Marek check the deployment? | Answers fall back to quoted passages until it is back |
| ERP runtime key for the demo vCPPS | The ERP source stays off without it |
| Review of the Qdrant, embeddings and document-database gaps, and where the branch is deployed for testing | Needed to run the Workbench on real documents and on a deployed stack |
| Approved manuals for 3 demo vCPPS | Testing still uses our synthetic manuals |
