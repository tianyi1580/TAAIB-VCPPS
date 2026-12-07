# Sprint 1 local review runbook

Run from the platform repository root. Inputs are synthetic; nothing here contacts a client endpoint or uses the deployment `.env`. The results are local evidence, not client deployment acceptance.

## 1. Ingestion and lifecycle proof

Requires Docker and the local RAG images. If Docker listens on a non-default socket, export `DOCKER_HOST` for it first instead of changing the global Docker context.

```sh
docker-compose -f intelligence/docker-compose.rag-local.yml up -d --no-build mongo qdrant embeddings

# If the local images do not exist, build them with the same compose file first:
# docker-compose -f intelligence/docker-compose.rag-local.yml build embeddings rag-ingest

review_root="$PWD"
review_output="$review_root/regression-output/sprint1-review-new"
mkdir -p "$review_output"
docker run --rm --network taaib-rag-local_default --read-only --tmpfs /tmp:rw,size=512m \
  -e PYTHONDONTWRITEBYTECODE=1 -e MONGO_URI=mongodb://mongo:27017 \
  -e QDRANT_URL=http://qdrant:6333 -e EMBEDDINGS_URL=http://embeddings:8080 \
  -v "$review_root/services/rag-ingest:/app:ro" \
  -v "$review_root/scripts/sprint1-closeout:/review:ro" \
  -v "$review_output:/evidence" --entrypoint python taaib-rag-local-rag-ingest:latest \
  /review/verify_ingestion.py --out /evidence --source-commit "$(git rev-parse --short HEAD)"
```

Wait for mongo, qdrant and embeddings to be healthy before running. Use a fresh output directory each time: the runner refuses an existing `ingestion.json` and creates uniquely named stores. It keeps the MongoDB and Qdrant data for review and never drops an existing store. The output records the store names, code and fixture hashes, parser and model versions and each sync result. Overall PASS includes the expected failure (exit code 1) of the scanned PDF.

Review `initial-documents.csv` next to the matching initial MongoDB and Qdrant snapshots. The `unchanged-*` snapshots show that a rerun changes nothing; the `superseded-*` snapshots show that a replaced file keeps its old text and loses its old points. The 20-question check only proves that the labelled pages survive chunking. Retrieval quality and leakage are tested separately once scoped document search exists.

## 2. Local HTTP and the mounted host boundary

Build a separate review ws-b image from the current Dockerfile. Older cached `intelligence-ws-b` images may lack the Seed dependencies, and `/ready` alone does not prove that the workbench mounted. The compose file uses read-only source mounts, an internal network, no host ports, no deployment `.env`, an unreachable ws-a, an unreachable LLM and the existing ws-d mock repository.

```sh
docker build -f services/ws-b-knowledge-rag/Dockerfile -t taaib-ws-b-review:local .
docker-compose --project-name taaib-local-review --env-file /dev/null \
  -f scripts/sprint1-closeout/docker-compose.review.yml up -d --no-build

docker run --rm --network taaib-local-review_review --read-only --tmpfs /tmp:rw,size=64m \
  -e PYTHONDONTWRITEBYTECODE=1 \
  -v "$review_root/scripts/sprint1-closeout:/review:ro" \
  -v "$review_root/scripts/track1-regression:/requests:ro" \
  -v "$review_output:/evidence" --entrypoint python taaib-rag-local-rag-ingest:latest \
  /review/capture_http.py --requests /requests/requests.json --out /evidence/http-before.json

docker run --rm --network taaib-local-review_review --read-only --tmpfs /tmp:rw,size=64m \
  -e PYTHONDONTWRITEBYTECODE=1 \
  -v "$review_root/scripts/sprint1-closeout:/review:ro" \
  -v "$review_output:/evidence" --entrypoint python taaib-rag-local-rag-ingest:latest \
  /review/capture_host_denials.py --out /evidence/host-denials-http.json
```

After a code change, restart the affected review service and repeat `capture_http.py` with a fresh output filename and `--compare /evidence/http-before.json`. Keep before and after files unchanged; do not rewrite goldens to hide a change. The comparison normalizes only generated UUIDs, times, durations and memory addresses; strings taken from the requests stay exact. Inspect the raw responses as well.

`capture_host_denials.py` requires `/rag/workbench/status` to report both mandatory checks as enabled, then tests four routes without identity and with ws-a unreachable. Own-vCPPS access, cross-scope denials, replacement of a browser-supplied actor and replay against the stored scope are tested against the real app and factory with a fake host transport:

```sh
PYTHONDONTWRITEBYTECODE=1 PYTHON_DOTENV_DISABLED=1 \
  PYTHONPATH=services/five-source-workbench/src python -m pytest \
  services/five-source-workbench/tests/test_ws_a_security.py \
  services/five-source-workbench/tests/test_ws_a_host_contract.py \
  services/ws-b-knowledge-rag/tests/test_platform_mount.py -q -o asyncio_mode=auto
python scripts/track1-regression/run.py
# From frontend/: npm run test:workbench; npm run build
```

Use an isolated Python environment with the Seed test dependencies and the [legacy route requirements](../track1-regression/requirements.txt). `npm run build` rewrites the tracked `frontend/dist`; keep those files out of review commits unless a release build is intended.

## 3. Evidence and cleanup

Run outputs go to `regression-output/`, which is git-ignored, so committing source does not include them. Archive the output directory with a `SHA256SUMS` file and attach the archive to the review.

```sh
# Remove only the disposable HTTP review stack; keep the RAG data for review.
docker-compose --project-name taaib-local-review --env-file /dev/null \
  -f scripts/sprint1-closeout/docker-compose.review.yml down
```

Never use `down -v`, a global prune or a database drop as part of this review.
