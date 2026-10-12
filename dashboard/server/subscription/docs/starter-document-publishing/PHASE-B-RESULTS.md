# Phase B — Foundation (complete, local)

**Branch:** `feature/starter-document-publishing` (not pushed per request)  
**Baseline:** Phase A on `eb86560`

## Delivered

| Area | Location |
|------|----------|
| Template public flags | `models/IndustryUseCaseTemplate.js` — `starterPublication`, `starterPublishedAt` |
| Attachment model | `models/StarterUseCaseDocumentAttachment.js` |
| Revision model | `models/StarterUseCaseDocumentRevision.js` |
| Processing job model | `models/StarterUseCaseDocumentProcessingJob.js` |
| Domain policy | `services/starterDocuments/starterDocumentDomain.js` |
| Linux storage | `services/starterDocuments/starterDocumentStorage.js` |
| Use-case port | `services/starterDocuments/starterDocumentUseCasePort.js` |
| Repository (CAS + activation txn) | `services/starterDocuments/starterDocumentRepository.js` |
| Barrel export | `services/starterDocuments/index.js` |

## Tests

```bash
cd dashboard/server
node subscription/tests/starterDocumentTests.js
```

Optional Mongo integration:

```bash
RUN_STARTER_DOC_DB_TESTS=1 MONGODB_URI=mongodb://... node subscription/tests/starterDocumentTests.js
```

## Env (Phase C+)

```bash
STARTER_DOC_STORAGE_ROOT=/absolute/private/path
```

## Not in Phase B

- HTTP routes, upload stream, worker, ClamAV, admin/public UI

## Next: Phase C

Protected admin API + upload + processing worker.
