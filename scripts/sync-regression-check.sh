#!/usr/bin/env bash
# Lightweight regression checks for sync/* branches: compose config
# validation plus Python and Node syntax checks. No secrets, no deploys.
# Busybox/POSIX-safe (Alpine CI image). Do not use sed patterns that
# contain `${` — busybox sed treats `\{` as a bad regex.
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

# Names of ${VAR} / ${VAR:-} / ${VAR:?} references in compose files.
# awk only — busybox sed cannot parse s/^${// .
compose_var_names() {
  awk '
    {
      s = $0
      while (match(s, /\$\{[A-Za-z_][A-Za-z0-9_]*/)) {
        print substr(s, RSTART + 2, RLENGTH - 2)
        s = substr(s, RSTART + RLENGTH)
      }
    }
  ' "$@" | sort -u
}

# Dummy env for `docker compose config` only. Never printed.
# Starts from .env.example, fills empty or missing keys with a placeholder.
build_dummy_env() {
  local dest="$1"
  shift
  local raw="${dest}.raw"

  if [[ -f .env.example ]]; then
    grep -E '^[A-Za-z_][A-Za-z0-9_]*=' .env.example > "${raw}" || true
  else
    : > "${raw}"
  fi

  # Fill empty values from the example file. Do not print dest.
  awk -F= '
    /^[A-Za-z_][A-Za-z0-9_]*=/ {
      key = $1
      val = substr($0, index($0, "=") + 1)
      if (val ~ /^[[:space:]]*$/) val = "ci-placeholder"
      print key "=" val
    }
  ' "${raw}" > "${dest}"

  local name
  while IFS= read -r name; do
    [[ -n "${name}" ]] || continue
    if ! grep -qE "^${name}=" "${dest}"; then
      printf '%s=%s\n' "${name}" "ci-placeholder" >> "${dest}"
    fi
  done < <(compose_var_names "$@")

  rm -f "${raw}"
}

# Compose 2.31+ validates each -f file on its own, so a later override cannot
# fix `gpus: all` in docker-compose.yml. Rewrite copies for validation only.
# Production compose is not changed. `gpus: all` becomes a list equivalent.
normalize_compose_file() {
  local src="$1" dest="$2"
  mkdir -p "$(dirname "${dest}")"
  awk '
    /^[[:space:]]*gpus:[[:space:]]*all[[:space:]]*$/ ||
    /^[[:space:]]*gpus:[[:space:]]*"all"[[:space:]]*$/ ||
    /^[[:space:]]*gpus:[[:space:]]*'\''all'\''[[:space:]]*$/ {
      match($0, /^[[:space:]]*/)
      ind = substr($0, 1, RLENGTH)
      print ind "gpus:"
      print ind "  - driver: nvidia"
      print ind "    count: all"
      print ind "    capabilities: [gpu]"
      next
    }
    { print }
  ' "${src}" > "${dest}"
}

# --- docker compose config -------------------------------------------------
validate_compose() {
  local files=("$@")
  local args=()
  local f dest
  for f in "${files[@]}"; do
    if [[ ! -f "${f}" ]]; then
      report "SKIP compose: missing ${f}"
      return 0
    fi
    dest="${tmpdir}/compose-files/${f}"
    normalize_compose_file "${f}" "${dest}"
    args+=(-f "${dest}")
  done
  args+=(--env-file "${tmpdir}/compose.env")
  report "Checking docker compose config: ${files[*]}"
  # --project-directory keeps relative paths against the repo, not the temp copies.
  # --quiet avoids printing the rendered compose file (it can contain secrets).
  if docker compose --project-directory "${root}" "${args[@]}" config --quiet; then
    report "OK  ${files[*]}"
  else
    report "FAIL ${files[*]}"
    failed=1
  fi
}

tmpdir="$(mktemp -d)"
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
