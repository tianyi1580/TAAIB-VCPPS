#!/usr/bin/env bash
# Lightweight regression checks for sync/* branches: compose config
# validation plus Python and Node syntax checks. No secrets, no deploys.
set -euo pipefail

root="$(git rev-parse --show-toplevel 2>/dev/null || pwd)"
cd "${root}"

failed=0
created_dotenv=0
tmpdir=""

report() {
  printf '%s\n' "$*"
}

cleanup() {
  if [[ "${created_dotenv}" -eq 1 && -f .env ]]; then
    rm -f .env
  fi
  if [[ -n "${tmpdir}" && -d "${tmpdir}" ]]; then
    rm -rf "${tmpdir}"
  fi
}
trap cleanup EXIT

# Build a dummy env file for `docker compose config` only. Never printed.
# Starts from .env.example, fills empty or missing keys with a placeholder,
# including ${VAR} names referenced by the compose files.
build_dummy_env() {
  local dest="$1"
  shift
  if [[ -f .env.example ]]; then
    grep -E '^[A-Za-z_][A-Za-z0-9_]*=' .env.example > "${dest}" || true
  else
    : > "${dest}"
  fi

  local names name
  names="$(grep -oE '\$\{[A-Za-z_][A-Za-z0-9_]*' "$@" 2>/dev/null | sed 's/^\$\{//' | sort -u || true)"
  for name in ${names}; do
    if grep -qE "^${name}=" "${dest}"; then
      if grep -qE "^${name}=[[:space:]]*$" "${dest}"; then
        # Keep the key, give it a non-empty dummy so interpolation is defined.
        sed -i "s/^${name}=[[:space:]]*$/${name}=ci-placeholder/" "${dest}"
      fi
    else
      printf '%s=%s\n' "${name}" "ci-placeholder" >> "${dest}"
    fi
  done
}

# Compose 2.31+ (CI image) rejects the production shorthand `gpus: all`
# ("services.mistral.gpus must be a list"). This validation-only override
# is equivalent and is never used for deploys.
write_gpus_override() {
  local dest="$1"
  cat > "${dest}" <<'YAML'
services:
  mistral:
    gpus:
      - driver: nvidia
        count: all
        capabilities: [gpu]
YAML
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
  args+=(-f "${tmpdir}/gpus-list.yml")
  args+=(--env-file "${tmpdir}/compose.env")
  report "Checking docker compose config: ${files[*]}"
  # --quiet avoids printing the rendered compose file (it can contain secrets).
  # Errors still go to stderr.
  if docker compose "${args[@]}" config --quiet; then
    report "OK  ${files[*]}"
  else
    report "FAIL ${files[*]}"
    failed=1
  fi
}

tmpdir="$(mktemp -d)"
write_gpus_override "${tmpdir}/gpus-list.yml"
build_dummy_env "${tmpdir}/compose.env" \
  docker-compose.yml \
  overrides/database/docker-compose.override.yml \
  overrides/application/docker-compose.override.yml \
  calculator/compose.calculator.yml \
  overrides/webserver/docker-compose.override.yml

# compose env_file: .env requires a file in the project dir. Do not overwrite
# a real .env; in CI there is none, so install the dummy and remove it later.
if [[ ! -f .env ]]; then
  cp "${tmpdir}/compose.env" .env
  created_dotenv=1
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
