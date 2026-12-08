# Demo path: selected-vCPPS isolation

Georgia Tech Team 6347 · release `main` `954c7b3`, running as `adfca2b` · updated 8 December 2026

The walkthrough shows that every Workbench answer is built only from the selected vCPPS's evidence, that another tenant's vCPPS is refused, and that each answer can be replayed by its correlation ID. Part A runs on the platform with the production settings (AAS, telemetry and Descriptive AI on). Part B runs on the local stack in [local-env/](local-env/), where documents are on too. Each step lists what you should see.

## Part A: on the platform (about 10 minutes)

Needs a platform account created on client.tiemac.com and approved by Tiemac, with an active subscription and at least two vCPPS in its tenant, each with a saved Guided Workflow run.

Without such an account, run Part A on the local stack instead: `./local.sh up --production-settings`, `./local.sh refresh`, then use **Synthetic Line 01 (demo)** and **Line 02** as the two vCPPS. ws-b, ws-c and ws-d-rag then run with the platform's settings. On 8 Dec 2026, steps 2, 3, 5, 6 and 7 gave the results below in the browser on synthetic data, and `./local.sh check` confirmed the cross-tenant refusal and replay of steps 10 to 12. With the local stand-ins the context header reads Site, Plant and AAS path "Not available". See [local-env/README.md](local-env/README.md#two-modes).

| Step | Action | Expected |
|---|---|---|
| 1 | Sign in at https://intelligence.tiemac.com/intelligence/. Select the first vCPPS in Guided Workflow and click **Open Dashboard**. Wait about 30 s for the run. | The dashboard loads. The Overview throughput card shows unit, window, source and time, or "No data" for an empty window. |
| 2 | Open the **Five-Source Workbench** tab. | The context header shows your tenant (from your session, not selectable), the vCPPS and the time window of the saved run. Source tiles: A, T and D ready; E unavailable. R also reads READY because its health probe passes, although document search is off (a known limitation). |
| 3 | Ask *What is happening right now on the selected line?* (Q006). Wait up to a minute. | A and T selected, D, R and E skipped with a reason code each. An answer in plain text with a citation on every sentence; machines named "Name (ID)". |
| 4 | Open the **Evidence Inspector** and **Replay / Audit**. Copy the correlation ID. | Every evidence item carries this vCPPS's tenant and vCPPS IDs and its source and time. |
| 5 | Ask *Why is throughput down on this vCPPS compared with the prior window?* (Q011). | A, T and D selected; the D tile reads RETURNED; D items show provenance and freshness. |
| 6 | Ask *What is the correct startup procedure for the selected packaging line?* (Q001). | **Answer withheld**: R is required and the document source is unavailable. No answer is made up from the other sources. |
| 7 | Ask *Is current plant operation putting business commitments at risk?* (Q010). | **Answer withheld** with "Selected source ERP is not bound to the deployed environment." The Replay / Audit panel says no ERP evidence was used. |
| 8 | Switch to the second vCPPS in Guided Workflow and open its dashboard. Return to the Workbench. | The previous answer and evidence are cleared. The header shows the second vCPPS. |
| 9 | Ask Q006 again. | Evidence and citations come only from the second vCPPS; no item carries the first vCPPS's ID. |
| 10 | In **Replay / Audit**, paste the correlation ID from step 4. | The stored record of the first answer: question, plan, evidence, gaps and answer as they were. |
| 11 | Paste a made-up correlation ID. | "No replay record with this correlation ID. Check the ID; a record is also gone if it is older than 24 hours or the service restarted since the answer." (HTTP 404; an expired record of your own tenant returns 410.) |
| 12 | Optional, API: send `POST /intelligence/rag/workbench/query/plan` with a vCPPS ID of another tenant, using your session. | HTTP 403 `CONTEXT_UNAUTHORIZED`. Replay of another tenant's correlation ID also returns 403. |

## Part B: on the local stack, with documents (about 15 minutes)

Start the stack as described in [local-env/README.md](local-env/README.md) and run `./local.sh refresh` within the hour before the demo. Synthetic Line 01 and Line 02 belong to the demo user's tenant; Line 03 belongs to another tenant.

| Step | Action | Expected |
|---|---|---|
| 1 | Open http://127.0.0.1:8088/intelligence/, select **Synthetic Line 01 (demo)**, **Open Dashboard**, wait 30 s, open the **Five-Source Workbench** tab. | Context header shows tenant-a and Line 01. Tiles A, T, D and R ready, E unavailable. |
| 2 | Ask Q001, *What is the correct startup procedure for the selected packaging line?* | A and R selected. The answer cites Line 01's operating manual, page 1, with the checklist word AMBER-READY; R shows PARTIAL with `R_CORPUS_INCOMPLETE` (one scanned manual not indexed). Click the citation: the PDF opens at page 1. |
| 3 | Open **Readiness and policy → Documents**. | Four of five Line 01 manuals indexed and approved; the scanned PDF FAILED (`PARSE_EMPTY`), not searchable. |
| 4 | Ask *Which constraint is limiting the selected vCPPS most strongly?* (Q037). | Four sources selected (A, T, D, R); an answer with citations from several sources. |
| 5 | Switch to **Synthetic Line 02 (demo)**, open its dashboard, return to the Five-Source Workbench and ask Q001 again. | The answer cites Line 02's own manual (COBALT-READY), never Line 01's. |
| 6 | From a terminal: `./local.sh ask "What is the correct startup procedure for the selected packaging line?" line-03` | HTTP 403 `CONTEXT_UNAUTHORIZED`: Line 03 belongs to tenant-b. |
| 7 | Ask Q010 and *Can this AI recommendation be approved for execution?* (Q099). | Both withheld with "Selected source ERP is not bound to the deployed environment." Q099 also gets `PLANT_AUTHORITY_NOT_BOUND`. |
| 8 | Replay the Line 01 correlation ID from step 2. | The stored record, including the question and the Line 01 citations. |

Steps 2, 5 and 6 of Part B were run from the terminal on 7 Dec 2026 on a local stack built from the release tree: Line 01 answered with its own manual (gap `R_CORPUS_INCOMPLETE` for the scanned PDF), Line 02 answered with its own manual, Line 03 returned 403.

## Automated version

The same isolation runs without a browser in CI on every push: `scripts/scoped-evidence-isolation/` asks each vCPPS's unique marker question under the other vCPPS and fails if any passage, citation or model input crosses over. See [evidence/isolation-and-failure-report.md](evidence/isolation-and-failure-report.md).
