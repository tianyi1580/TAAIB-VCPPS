#!/usr/bin/env bash
# Local environment for the Track 1 Intelligence Layer (Five-Source Workbench). See README.md.
#   ./local.sh setup     first run: stores, synthetic plant data, documents, build and start (10-20 min)
#   ./local.sh up        start everything (add --build after pulling new code)
#   ./local.sh up --production-settings   same, but ws-b, ws-c and ws-d-rag get the platform's settings (documents off)
#   ./local.sh refresh   fresh telemetry and a new saved run; run within the hour before a demo
#   ./local.sh ask "question" [line-01|line-02|line-03]
#   ./local.sh check     pre-flight check before a demo: PASS / WARN / FAIL per item (about 3 minutes)
#   ./local.sh status | logs [service] | down | reset
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
export LOCAL_ENV_DIR="$HERE"

die() { echo "error: $*" >&2; exit 1; }

load_env() {
  [ -f "$HERE/.env" ] || die "no .env yet: run ./local.sh setup"
  set -a; . "$HERE/.env"; set +a
  export LOCAL_PORT="${LOCAL_PORT:-8088}" APP_PROJECT="${APP_PROJECT:-taaib-local}" RAG_PROJECT="${RAG_PROJECT:-taaib-local-rag}"
  [ -d "$TAAIB_REPO/intelligence" ] || die "TAAIB_REPO ($TAAIB_REPO) is not a checkout of the client repository"
  command -v docker >/dev/null || die "docker not found"
  docker info >/dev/null 2>&1 || die "Docker is not running (on a Mac: colima start, or open Docker Desktop)"
  if docker compose version >/dev/null 2>&1; then DC=(docker compose); else DC=(docker-compose); fi
}

load_llm() {
  # LLM endpoint and token come from the shell environment (export LLM_API_URL and LLM_API_TOKEN before starting);
  # they are passed to the containers and never written to disk.
  LLM_API_URL="${LLM_API_URL:-}" LLM_API_TOKEN="${LLM_API_TOKEN:-}"
  if [ -z "$LLM_API_URL" ] || [ -z "$LLM_API_TOKEN" ]; then
    echo "note: LLM_API_URL / LLM_API_TOKEN not set; answers will show quoted evidence (LLM_UNAVAILABLE)." >&2
    LLM_API_URL="http://llm-not-configured.invalid/v1/chat/completions" LLM_API_TOKEN="not-configured"
  fi
  export LLM_API_URL LLM_API_TOKEN
}

APP_EXTRA=()
rag()  { "${DC[@]}" -p "$RAG_PROJECT" -f "$TAAIB_REPO/intelligence/docker-compose.rag-local.yml" "$@"; }
app()  { "${DC[@]}" -p "$APP_PROJECT" -f "$TAAIB_REPO/intelligence/docker-compose.intelligence.yml" -f "$HERE/compose.local.yml" ${APP_EXTRA[@]+"${APP_EXTRA[@]}"} "$@"; }

reload_proxies() {
  # nginx looks service addresses up once at start; reload so that recreated services are reached at their new address.
  app exec -T gateway nginx -s reload >/dev/null 2>&1 || true
  app exec -T auth-proxy nginx -s reload >/dev/null 2>&1 || true
}

current_mode() {
  # Production settings leave RAG_REPOSITORY unset on ws-d-rag (document search off).
  if app exec -T ws-d-rag printenv RAG_REPOSITORY >/dev/null 2>&1; then echo local; else echo production; fi
}

write_generated() {
  mkdir -p "$HERE/.generated"
  # Unsigned token with synthetic claims (alg "none"): the local auth stand-in sends it, nothing verifies a signature.
  local token
  token="$(python3 - <<'PY'
import base64, json
b = lambda o: base64.urlsafe_b64encode(json.dumps(o, separators=(",", ":")).encode()).rstrip(b"=").decode()
print(b({"alg": "none", "typ": "JWT"}) + "." + b({"sub": "demo-operator-a", "preferred_username": "demo.operator",
      "name": "Demo Operator", "email": "demo.operator@example.test", "tenantId": "tenant-a"}) + ".local")
PY
)"
  sed "s#__DEMO_TOKEN__#$token#" "$HERE/stubs/auth-proxy.conf.template" > "$HERE/.generated/auth-proxy.conf"
  # The client repository's compose files read intelligence/.env; create it from the local preset if it is missing.
  [ -f "$TAAIB_REPO/intelligence/.env" ] || cp "$TAAIB_REPO/intelligence/.env.local.example" "$TAAIB_REPO/intelligence/.env"
}

seed_plant() {
  echo "== synthetic vCPPS documents (line-01, line-02 of tenant-a; line-03 of tenant-b)"
  rag exec -T mongo mongosh --quiet --eval "$(python3 "$HERE/seed/seed_vcpps.py" "$TAAIB_REPO")"
}

ingest_documents() {
  echo "== synthetic manuals: parse, embed, index, approve (line-01 has one scanned PDF that fails on purpose)"
  for scope in tenant-a/line-01 tenant-a/line-02 tenant-b/line-03; do
    RAG_FIXTURES="$TAAIB_REPO/services/rag-ingest/fixtures/synthetic" rag --profile tools run --rm rag-ingest \
      sync --tenant "${scope%/*}" --vcpps "${scope#*/}" --source "/fixtures/$scope" --approve --by fixture-author@example.invalid \
      | tail -n 3 || true
  done
}

refresh() {
  echo "== fresh synthetic telemetry (7 days, one row per minute per signal)"
  python3 "$HERE/seed/seed_telemetry.py" | app exec -T timescale psql -q -U demo -d telemetry >/dev/null
  echo "== new saved run for Synthetic Line 01"
  python3 - "$HERE/run-context.json" "$LOCAL_PORT" <<'PY'
import json, sys, urllib.request, uuid
from datetime import datetime, timedelta, timezone
end = datetime.now(timezone.utc).replace(second=0, microsecond=0) - timedelta(minutes=1)
start = end - timedelta(days=7)
iso = lambda t: t.strftime("%Y-%m-%dT%H:%M:%S.000Z")
body = {"tenant": "tenant-a", "vcpps": "line-01", "stream": "stream-1", "modeling_type": "agentic_orchestration",
        "goals": ["anomaly_detection", "forecasting", "predictive_maintenance", "explain_system_behavior", "sop_retrieval"],
        "selected_descriptive_models": ["anomaly_detection", "predictive_maintenance", "forecasting"], "agentic_enabled": True,
        "horizon": "shift", "sku_mode": "all", "target_skus": ["SKU1", "SKU2"],
        "time_window": {"label": None, "start_utc": iso(start), "end_utc": iso(end)},
        "idempotency_key": str(uuid.uuid4()), "user_id": "demo-operator-a", "user_display_name": "Demo Operator"}
req = urllib.request.Request(f"http://127.0.0.1:{sys.argv[2]}/intelligence/api/modeling-context", data=json.dumps(body).encode(),
                             headers={"Content-Type": "application/json"}, method="POST")
rec = json.loads(urllib.request.urlopen(req, timeout=60).read())
json.dump({"run_id": rec["run_id"], "time_window": {"start": iso(start), "end": iso(end)}}, open(sys.argv[1], "w"))
print("saved run:", rec["run_id"], "window ends", iso(end))
PY
  echo "== check: telemetry question on line-01"
  python3 "$HERE/tools/ask.py" "What is happening right now on the selected line?" line-01 "$(cat "$HERE/run-context.json")"
}

wait_ready() {
  echo "== waiting for http://127.0.0.1:$LOCAL_PORT/intelligence/"
  for _ in $(seq 1 90); do
    curl -fsS -o /dev/null "http://127.0.0.1:$LOCAL_PORT/intelligence/" 2>/dev/null && { echo "ready"; return 0; }
    sleep 2
  done
  die "the gateway did not answer; see ./local.sh status and ./local.sh logs"
}

cmd="${1:-help}"; shift || true
case "$cmd" in
  setup)
    if [ ! -f "$HERE/.env" ]; then
      sed "s#\$HOME#$HOME#g" "$HERE/env.example" > "$HERE/.env"
      echo "TIMESCALE_PASSWORD=$(python3 -c 'import secrets; print(secrets.token_hex(12))')" >> "$HERE/.env"
      echo "created local-env/.env; check TAAIB_REPO in it, then run setup again if they are wrong."
    fi
    load_env; load_llm; write_generated
    echo "== stores: MongoDB, Qdrant, embeddings (first build downloads the embedding model)"
    rag up -d --build --wait mongo qdrant embeddings
    seed_plant
    ingest_documents
    echo "== application services (first build takes several minutes)"
    app up -d --build --wait timescale
    app up -d --build
    reload_proxies
    wait_ready
    refresh
    echo; echo "Open http://127.0.0.1:$LOCAL_PORT/intelligence/";;
  up)
    load_env; load_llm; write_generated
    if [ "${1:-}" = "--production-settings" ]; then shift; APP_EXTRA=(-f "$HERE/compose.production-settings.yml"); fi
    rag up -d --wait mongo qdrant embeddings
    app up -d "$@"
    reload_proxies
    wait_ready
    if [ "$(current_mode)" = production ]; then
      echo "Mode: production settings for ws-b, ws-c and ws-d-rag (document search off). Back to local settings: ./local.sh up"
    else
      echo "Mode: local settings (document search on). Platform behaviour: ./local.sh up --production-settings"
    fi
    echo "Open http://127.0.0.1:$LOCAL_PORT/intelligence/  (run ./local.sh refresh within the hour before a demo)";;
  check) load_env; load_llm; [ -f "$HERE/run-context.json" ] || die "run ./local.sh refresh first"
         python3 "$HERE/tools/check.py" "$(current_mode)" "$HERE/run-context.json";;
  refresh) load_env; load_llm; refresh;;
  ask) load_env; [ -f "$HERE/run-context.json" ] || die "run ./local.sh refresh first"
       python3 "$HERE/tools/ask.py" "$1" "${2:-line-01}" "$(cat "$HERE/run-context.json")";;
  status) load_env; load_llm; rag ps; app ps; echo "Mode: $(current_mode) settings";;
  logs) load_env; load_llm; app logs --tail 100 "$@";;
  down) load_env; load_llm; app stop; rag stop;;
  reset)
    load_env; load_llm
    read -r -p "Delete all local data of $APP_PROJECT and $RAG_PROJECT (synthetic only)? [y/N] " ok
    [ "$ok" = "y" ] || exit 0
    app down -v; rag down -v; rm -rf "$HERE/.generated" "$HERE/run-context.json";;
  *) sed -n '2,8p' "$0";;
esac
