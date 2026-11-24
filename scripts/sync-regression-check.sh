#!/usr/bin/env bash
# Lightweight regression checks for sync/* branches: compose config
# validation plus Python and Node syntax checks. No secrets, no deploys.
set -euo pipefail

root="$(git rev-parse --show-toplevel 2>/dev/null || pwd)"
cd "${root}"

failed=0
report() {
  printf '%s\n' "$*"
}

# --- docker compose config -------------------------------------------------
validate_compose() {
  local files=("$@")
  local args=()
  local f
  for f in "${files[@]}"; do
    if [[ ! -f "${f}" ]]; then
      report "SKIP compose: missing ${f}"
      return 0
    fi
    args+=(-f "${f}")
  done
  report "Checking docker compose config: ${files[*]}"
  if docker compose "${args[@]}" config --quiet; then
    report "OK  ${files[*]}"
  else
    report "FAIL ${files[*]}"
    failed=1
  fi
}

if [[ -f .env.example && ! -f .env ]]; then
  # Compose interpolation needs values; use the example file, never print it.
  cp .env.example .env
fi

if command -v docker >/dev/null 2>&1 && docker compose version >/dev/null 2>&1; then
  validate_compose docker-compose.yml
  validate_compose docker-compose.yml overrides/database/docker-compose.override.yml
  validate_compose docker-compose.yml overrides/application/docker-compose.override.yml
  validate_compose docker-compose.yml overrides/application/docker-compose.override.yml calculator/compose.calculator.yml
  validate_compose docker-compose.yml overrides/webserver/docker-compose.override.yml
else
  report "docker compose is not available; failing compose validation"
  failed=1
fi

# --- file inventory --------------------------------------------------------
# Exclude vendored, generated, and cache paths from syntax checks.
prune=(
  -path './.git' -o
  -path './.sync-work' -o
  -path '*/node_modules/*' -o
  -path '*/.venv/*' -o
  -path '*/venv/*' -o
  -path '*/__pycache__/*' -o
  -path '*/dist/*' -o
  -path '*/build/*' -o
  -path '*/out/*' -o
  -path '*/coverage/*' -o
  -path '*/.next/*' -o
  -path '*/vendor/*' -o
  -path '*/.idea/*'
)

is_minified() {
  case "$1" in
    *.min.js|*.min.mjs|*.min.cjs) return 0 ;;
    *) return 1 ;;
  esac
}

# --- Python syntax ---------------------------------------------------------
py_fail=0
py_count=0
while IFS= read -r -d '' file; do
  py_count=$((py_count + 1))
  if ! python3 -m py_compile "${file}" 2>"${file}.pyerr"; then
    report "FAIL python ${file}"
    sed -n '1,8p' "${file}.pyerr" || true
    py_fail=1
  fi
  rm -f "${file}.pyerr"
done < <(find . \( "${prune[@]}" \) -prune -o -type f -name '*.py' -print0)

if [[ "${py_count}" -eq 0 ]]; then
  report "No Python files found to check"
else
  if [[ "${py_fail}" -eq 0 ]]; then
    report "OK  Python syntax (${py_count} files)"
  else
    failed=1
  fi
fi

# --- Node syntax -----------------------------------------------------------
if ! command -v node >/dev/null 2>&1; then
  report "FAIL node is not installed"
  failed=1
else
  js_fail=0
  js_count=0
  while IFS= read -r -d '' file; do
    if is_minified "${file}"; then
      continue
    fi
    js_count=$((js_count + 1))
    if ! node --check "${file}" 2>"${file}.jserr"; then
      report "FAIL node ${file}"
      sed -n '1,8p' "${file}.jserr" || true
      js_fail=1
    fi
    rm -f "${file}.jserr"
  done < <(find . \( "${prune[@]}" \) -prune -o -type f \( -name '*.js' -o -name '*.mjs' -o -name '*.cjs' \) -print0)

  if [[ "${js_count}" -eq 0 ]]; then
    report "No JavaScript files found to check"
  else
    if [[ "${js_fail}" -eq 0 ]]; then
      report "OK  Node syntax (${js_count} files)"
    else
      failed=1
    fi
  fi
fi

if [[ "${failed}" -ne 0 ]]; then
  report "Regression checks failed"
  exit 1
fi
report "Regression checks passed"
exit 0
