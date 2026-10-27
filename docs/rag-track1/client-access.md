# Client API Access

Received from Tiemac on Teams, 27 October 2026: the vcpps-api key (Q-05), the LLM endpoint and token (Q-06), and the Spark master endpoint. This repository is private to the team; the credential values are in section 0.

## 0. Credentials

| Variable | Used as | Value |
|---|---|---|
| `VCPPS_API_KEY` | `X-API-Key` header for `https://api.tiemac.com` | `tsk_Xk9mP2rN5qL8vF3wJ7dB0hT4yC6uA1oE8nR3sW5iQpK2zL7fM9bH` |
| `LLM_API_TOKEN` | `Authorization: Bearer <token>` for `https://llm-api.tiemac.com` | `cds19Dqt9TgYteMyKISqgpZFzWwEkeK1dasdewf` |

Use them only through environment variables or git-ignored env files (for example `intelligence/.env` in the platform checkout). Do not copy them into the platform repo, code, prompts, traces, evidence or screenshots. If Tiemac rotates a value, update this table.

## 1. vcpps-api (Q-05)

| Item | Value |
|---|---|
| Base URL | `https://api.tiemac.com` |
| Interactive docs | `https://api.tiemac.com/api-docs/` (the page asks for a TAAIBRealm sign-in) |
| Authentication | Header `X-API-Key: <VCPPS_API_KEY>` |
| Example vCPPS | Combined cycle power plant: `VCPPS-20121a09-da1e-4bf6-9b2a-8486d2f6dea5-1791367718720`; Tire_Line_100312: `VCPPS-20121a09-da1e-4bf6-9b2a-8486d2f6dea5-1792145083646` |
| Document routes we use | `GET /vcpps/{vcppsId}/documents`; `GET /vcpps/{vcppsId}/documents/{machinery\|process-area\|maintenance\|bom-{skuId}}/{idShort}/download` |
| Route we do not use | `POST /vcpps/{vcppsId}/documents/upload` (sources stay read-only; uploads go through the dashboard) |

The upload route writes the file as a BaSyx attachment (`submodel-elements/{idShort}/attachment`), so the document list is the AAS content. See `docu/AAS_DOCUMENT_UPLOAD_GUIDANCE.md` in the platform repo for slots and document types.

### Observed on 27 October (list only, nothing downloaded)

| vCPPS | SKUs | Submodels | Documents |
|---|---:|---:|---|
| Combined cycle power plant | 10 | 13 | 3 PDFs: `machinery / OperatingManual` ("Operating Manual.pdf"), `maintenance / MaintenanceDoc` ("Maintenance Record - CCPP.pdf"), `bom / SourceFile` for SKU1 ("BOS Structure - CCPP.pdf"); all version `v1.0`, effective and uploaded 12 October 2026 |
| Tire_Line_100312 | 2 | 5 | none |

Response shape: `vcppsId`, `count`, `availableSkuIds`, `submodels[]` (`section`, `submodelId`), `grouped` (keyed by submodel ID) and `documents[]`. Each document has flat fields `section`, `idShort`, `skuId`, `submodelId`, `title`, `fileName`, `contentType`, `version`, `effectiveDate`, `uploadedAt`, `uploadedBy`, `vendor`, `description`, `tags` and `downloadUrl`. The upload guidance shows these under a `meta` object; the live list returns them flat.

Notes for DOC-04:

- A slot is overwritten in place and `version` stayed `v1.0`, so change detection needs `uploadedAt` plus the content hash, not `version` alone.
- `uploadedBy` identifies a person. Keep it out of cards, traces and evidence.
- Only the power plant has documents, three of them. The 20-question set and canary documents stay synthetic.
- Downloading real client documents to team laptops still needs Q-13.

## 2. LLM API (Q-06)

| Item | Value |
|---|---|
| Chat endpoint | `POST https://llm-api.tiemac.com/v1/chat/completions` |
| Health | `GET https://llm-api.tiemac.com/health` |
| Authentication | Header `Authorization: Bearer <LLM_API_TOKEN>` |
| Request | `{"messages":[{"role":"user","content":"..."}]}` |
| Response | `{"result":"..."}`, not the OpenAI `choices` shape |
| Served by | `spark-api/` on `main`: FastAPI plus one Spark driver that forwards to the Mistral model; query examples in its README |
| Variables in code | `LLM_API_URL`, `LLM_API_TOKEN` (`backend/app/llm.py`) |

Code impact, found by reading the code, not by a live call: `backend/app/agentic_service.py` accepts both `result` and `choices`, but `backend/app/rag/llm_integration.py` reads only `choices`. A `result` response there goes to `_fallback_llm_response` ("Unexpected LLM response format"). Check this in B-03.

The token Tiemac sent is the same one that has been hard-coded in the platform repo since April 2026, so the rotation asked in Q-06 has not happened yet.

## 3. Spark master

`https://spark-master.tiemac.com/` sits behind Keycloak and opens only after signing in to the platform. The services above run on two Tiemac servers.

## 4. Credentials already in the platform repo

Both values are already committed in plain text in tiemac1/TAAIB-vCPPS, and therefore also in this GitHub copy's `main` and `georgia-tech/production` branches:

| Credential | Files on `main` and `georgia-tech/production` |
|---|---|
| vcpps-api key | `docker-compose.yml`, `intelligence/.env.localworking` |
| LLM token | `docker-compose.yml` and four tracked `backend/app/__pycache__/*.pyc` files; on `main` also `backend/app/llm.py` and `backend/app/agentic_service.py` |

W-02 removed the token from the `.py` sources on our branch, but the tracked `.pyc` files still contain it. Ask Tiemac to rotate both values and to move them into protected server-side variables (W-01/W-03).
