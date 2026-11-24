#!/usr/bin/env bash
# One-way, non-destructive sync of main into integration/ai-avcpps.
# Used by the GitLab CI job sync-main-to-integration. Never force-pushes
# and never pushes directly to main or integration/ai-avcpps.
set -euo pipefail

# Do not enable `set -x`: SYNC_BOT_TOKEN must never appear in logs.
export GIT_TERMINAL_PROMPT=0
export GIT_ASKPASS_REQUIRE=force
unset GIT_TRACE GIT_CURL_VERBOSE GIT_TRACE_PACKET

SOURCE_BRANCH="${SOURCE_BRANCH:-main}"
TARGET_BRANCH="${TARGET_BRANCH:-integration/ai-avcpps}"
BRANCH_PREFIX="${BRANCH_PREFIX:-sync/main-}"
SYNC_LABEL="${SYNC_LABEL:-sync}"
CONFLICT_LABEL="${CONFLICT_LABEL:-sync-conflict}"
API="${CI_API_V4_URL:-https://gitlab.com/api/v4}"
PROJECT_ID="${CI_PROJECT_ID:?CI_PROJECT_ID is required}"
SERVER_HOST="${CI_SERVER_HOST:-gitlab.com}"
PROJECT_PATH="${CI_PROJECT_PATH:?CI_PROJECT_PATH is required}"
REPO_HTTPS="https://${SERVER_HOST}/${PROJECT_PATH}.git"
WORKDIR="${CI_PROJECT_DIR:-$(pwd)}/.sync-work"
ASKPASS=""

if [[ -z "${SYNC_BOT_TOKEN:-}" ]]; then
  echo "ERROR: SYNC_BOT_TOKEN is empty."
  echo "Create a project access token with the Maintainer role and the api + write_repository scopes,"
  echo "store it as a masked, protected CI/CD variable named SYNC_BOT_TOKEN, and run this job on main."
  exit 1
fi

cleanup() {
  if [[ -n "${ASKPASS}" && -f "${ASKPASS}" ]]; then
    rm -f "${ASKPASS}"
  fi
  if [[ -d "${WORKDIR}" ]]; then
    rm -rf "${WORKDIR}"
  fi
}
trap cleanup EXIT

log() { printf '%s\n' "$*"; }
die() { printf 'ERROR: %s\n' "$*" >&2; exit 1; }

urlencode() {
  jq -nr --arg v "$1" '$v|@uri'
}

# Writes a GIT_ASKPASS helper that reads the token from the environment.
# The token is never written to disk or embedded in a remote URL.
install_askpass() {
  ASKPASS="$(mktemp)"
  chmod 700 "${ASKPASS}"
  cat > "${ASKPASS}" <<'EOF'
#!/bin/sh
case "$1" in
  *[Uu]sername*) printf '%s\n' "oauth2" ;;
  *) printf '%s\n' "${SYNC_BOT_TOKEN}" ;;
esac
EOF
  export GIT_ASKPASS="${ASKPASS}"
  export GIT_USERNAME=oauth2
}

# curl wrapper: METHOD path [json_body] -> response body on stdout.
# Prints HTTP errors to stderr and returns non-zero on non-2xx.
api() {
  local method="$1" path="$2" body="${3:-}"
  local url="${API}${path}"
  local tmp http
  tmp="$(mktemp)"
  if [[ -n "${body}" ]]; then
    http="$(curl -sS -X "${method}" \
      -H "PRIVATE-TOKEN: ${SYNC_BOT_TOKEN}" \
      -H "Content-Type: application/json" \
      -d "${body}" \
      -o "${tmp}" \
      -w '%{http_code}' \
      "${url}")" || { rm -f "${tmp}"; die "curl failed for ${method} ${path}"; }
  else
    http="$(curl -sS -X "${method}" \
      -H "PRIVATE-TOKEN: ${SYNC_BOT_TOKEN}" \
      -H "Content-Type: application/json" \
      -o "${tmp}" \
      -w '%{http_code}' \
      "${url}")" || { rm -f "${tmp}"; die "curl failed for ${method} ${path}"; }
  fi
  if [[ "${http}" -lt 200 || "${http}" -ge 300 ]]; then
    printf 'GitLab API %s %s failed (HTTP %s)\n' "${method}" "${path}" "${http}" >&2
    jq -c '{error: .error, message: .message, error_description: .error_description}' "${tmp}" 2>/dev/null >&2 \
      || head -c 800 "${tmp}" >&2
    printf '\n' >&2
    rm -f "${tmp}"
    return 1
  fi
  cat "${tmp}"
  rm -f "${tmp}"
}

ensure_label() {
  local name="$1" color="$2" desc="$3"
  local encoded
  encoded="$(urlencode "${name}")"
  if api GET "/projects/$(urlencode "${PROJECT_ID}")/labels/${encoded}" >/dev/null 2>&1; then
    return 0
  fi
  local payload
  payload="$(jq -n --arg name "${name}" --arg color "${color}" --arg desc "${desc}" \
    '{name: $name, color: $color, description: $desc}')"
  api POST "/projects/$(urlencode "${PROJECT_ID}")/labels" "${payload}" >/dev/null \
    || log "WARN: could not create label ${name} (it may already exist or permissions may be insufficient)"
}

# Non-bot project members with Maintainer (40) or Owner (50).
maintainer_ids() {
  local page=1 members='[]' chunk
  while true; do
    chunk="$(api GET "/projects/$(urlencode "${PROJECT_ID}")/members/all?per_page=100&page=${page}")" || break
    if [[ "$(jq 'length' <<<"${chunk}")" -eq 0 ]]; then
      break
    fi
    members="$(jq -s 'add' <<<"${members}"$'\n'"${chunk}")"
    if [[ "$(jq 'length' <<<"${chunk}")" -lt 100 ]]; then
      break
    fi
    page=$((page + 1))
  done
  jq -r '[.[] | select((.access_level // 0) >= 40)
           | select((.bot // false) | not)
           | select((.username // "") | test("bot$|_bot_|project_\\d+_bot") | not)
           | .id] | unique | join(",")' <<<"${members}"
}

# Open MRs into TARGET_BRANCH whose source branch starts with BRANCH_PREFIX.
find_open_sync_mr() {
  local page=1 encoded_target
  encoded_target="$(urlencode "${TARGET_BRANCH}")"
  while true; do
    local chunk
    chunk="$(api GET "/projects/$(urlencode "${PROJECT_ID}")/merge_requests?state=opened&target_branch=${encoded_target}&order_by=updated_at&sort=desc&per_page=100&page=${page}")" || die "failed to list open merge requests"
    if [[ "$(jq 'length' <<<"${chunk}")" -eq 0 ]]; then
      return 0
    fi
    local hit
    hit="$(jq -c --arg p "${BRANCH_PREFIX}" \
      '[.[] | select(.source_branch | startswith($p))] | .[0] // empty' <<<"${chunk}")"
    if [[ -n "${hit}" ]]; then
      printf '%s\n' "${hit}"
      return 0
    fi
    if [[ "$(jq 'length' <<<"${chunk}")" -lt 100 ]]; then
      return 0
    fi
    page=$((page + 1))
  done
}

mr_description() {
  local kind="$1" conflicts="${2:-}"
  local commits
  commits="$(git log --oneline --no-decorate "origin/${TARGET_BRANCH}..origin/${SOURCE_BRANCH}" | head -n 40 || true)"
  if [[ -z "${commits}" ]]; then
    commits="(no unique commits listed)"
  fi
  local more=""
  local count
  count="$(git rev-list --count "origin/${TARGET_BRANCH}..origin/${SOURCE_BRANCH}" 2>/dev/null || echo 0)"
  if [[ "${count}" -gt 40 ]]; then
    more=$'\n'"… and $((count - 40)) more commit(s)."
  fi

  if [[ "${kind}" == "conflict" ]]; then
    cat <<EOF
Automated one-way sync from \`${SOURCE_BRANCH}\` into \`${TARGET_BRANCH}\` hit merge conflicts.

This is a **conflict** merge request. It will **not** be auto-merged.

## Conflicting files
${conflicts:-"(could not list conflicting files)"}

## Incoming commits from \`${SOURCE_BRANCH}\` (not in \`${TARGET_BRANCH}\`)
\`\`\`
${commits}${more}
\`\`\`

## How to resolve
1. Developers (including \`@taaibantigravity\` and \`@taaibcodex\`) may push conflict resolutions onto this \`sync/*\` branch. Do not force-push and do not push to \`${TARGET_BRANCH}\`.
2. A Maintainer reviews the resolution, waits for the pipeline on this branch to pass, and merges the MR.

See \`docs/branch-sync.md\`.
EOF
  else
    cat <<EOF
Automated one-way, non-destructive sync from \`${SOURCE_BRANCH}\` into \`${TARGET_BRANCH}\`.

This merge request is set to merge when the pipeline succeeds. It never force-pushes and never pushes directly to \`${TARGET_BRANCH}\`.

## Incoming commits from \`${SOURCE_BRANCH}\`
\`\`\`
${commits}${more}
\`\`\`

If the pipeline fails, leave this MR open and inspect the \`sync-regression-check\` job. See \`docs/branch-sync.md\`.
EOF
  fi
}

upsert_mr() {
  local source_branch="$1" kind="$2" conflicts="${3:-}" existing_iid="${4:-}"
  local title labels desc payload path iid
  desc="$(mr_description "${kind}" "${conflicts}")"
  if [[ "${kind}" == "conflict" ]]; then
    title="sync-conflict: ${SOURCE_BRANCH} cannot merge cleanly into ${TARGET_BRANCH}"
    labels="${SYNC_LABEL},${CONFLICT_LABEL}"
  else
    title="sync: merge ${SOURCE_BRANCH} into ${TARGET_BRANCH}"
    labels="${SYNC_LABEL}"
  fi

  local assignees
  assignees="$(maintainer_ids || true)"
  log "Maintainer assignee ids: ${assignees:-none found}"

  if [[ -n "${existing_iid}" ]]; then
    path="/projects/$(urlencode "${PROJECT_ID}")/merge_requests/${existing_iid}"
    payload="$(jq -n \
      --arg title "${title}" \
      --arg desc "${desc}" \
      --arg labels "${labels}" \
      --arg ids "${assignees}" \
      '{
        title: $title,
        description: $desc,
        labels: $labels,
        state_event: "reopen"
      } + (if $ids == "" then {} else {assignee_ids: ($ids | split(",") | map(tonumber))} end)')"
    api PUT "${path}" "${payload}"
    iid="${existing_iid}"
  else
    path="/projects/$(urlencode "${PROJECT_ID}")/merge_requests"
    payload="$(jq -n \
      --arg src "${source_branch}" \
      --arg tgt "${TARGET_BRANCH}" \
      --arg title "${title}" \
      --arg desc "${desc}" \
      --arg labels "${labels}" \
      --arg ids "${assignees}" \
      '{
        source_branch: $src,
        target_branch: $tgt,
        title: $title,
        description: $desc,
        labels: $labels,
        remove_source_branch: false,
        squash: false,
        allow_collaboration: true
      } + (if $ids == "" then {} else {assignee_ids: ($ids | split(",") | map(tonumber))} end)')"
    local created
    created="$(api POST "${path}" "${payload}")"
    iid="$(jq -r '.iid' <<<"${created}")"
    printf '%s\n' "${created}"
  fi
  printf '%s\n' "${iid}" > "${WORKDIR}/.mr_iid"
}

enable_auto_merge() {
  local iid="$1"
  local path="/projects/$(urlencode "${PROJECT_ID}")/merge_requests/${iid}/merge"
  local payload
  payload="$(jq -n '{merge_when_pipeline_succeeds: true, should_remove_source_branch: false, squash: false}')"
  if api PUT "${path}" "${payload}" >/dev/null; then
    log "Enabled merge_when_pipeline_succeeds on !${iid}"
    return 0
  fi
  log "WARN: could not enable auto-merge on !${iid}. The merge request was left open for a Maintainer."
  return 0
}

remove_conflict_label() {
  local iid="$1"
  api PUT "/projects/$(urlencode "${PROJECT_ID}")/merge_requests/${iid}" \
    "$(jq -n --arg l "${CONFLICT_LABEL}" '{remove_labels: $l}')" >/dev/null \
    || log "WARN: could not remove ${CONFLICT_LABEL} from !${iid}"
}

conflict_file_list() {
  local files
  files="$(git diff --name-only --diff-filter=U || true)"
  if [[ -z "${files}" ]]; then
    printf '%s\n' "- (no unmerged paths recorded)"
    return 0
  fi
  printf '%s\n' "${files}" | sed 's/^/- /'
}

# List paths that would conflict in a merge of $2 into $1, without touching HEAD.
conflict_files_from_tree() {
  local ours="$1" theirs="$2" files
  files="$(git merge-tree --write-tree --name-only "${ours}" "${theirs}" 2>/dev/null | head -n 200 || true)"
  if [[ -z "${files}" ]]; then
    printf '%s\n' "- (could not list conflicting files)"
    return 0
  fi
  printf '%s\n' "${files}" | sed 's/^/- /'
}

git_push_branch() {
  local branch="$1"
  log "Pushing ${branch} (no force)"
  if ! git push --follow-tags origin "refs/heads/${branch}:refs/heads/${branch}"; then
    die "git push of ${branch} was rejected. Not force-pushing. If an existing sync branch diverged, resolve it in the open MR."
  fi
}

prepare_repo() {
  rm -rf "${WORKDIR}"
  mkdir -p "${WORKDIR}"
  log "Cloning ${PROJECT_PATH} (token is not stored in the remote URL)"
  git clone --origin origin "${REPO_HTTPS}" "${WORKDIR}/repo"
  cd "${WORKDIR}/repo"
  git config user.name "TAAIB branch sync"
  git config user.email "project_${PROJECT_ID}_bot@noreply.${SERVER_HOST}"
  git config --local push.default simple
  git config --local core.askPass "${ASKPASS}"
  # Full history of both parents and any existing sync branches is required for a real merge.
  git fetch --prune origin \
    "refs/heads/${SOURCE_BRANCH}:refs/remotes/origin/${SOURCE_BRANCH}" \
    "refs/heads/${TARGET_BRANCH}:refs/remotes/origin/${TARGET_BRANCH}" \
    "refs/heads/${BRANCH_PREFIX}*:refs/remotes/origin/${BRANCH_PREFIX}*"
  git rev-parse --verify "origin/${SOURCE_BRANCH}" >/dev/null
  git rev-parse --verify "origin/${TARGET_BRANCH}" >/dev/null
}

new_sync_branch_name() {
  TZ=Europe/Warsaw date +"${BRANCH_PREFIX}%Y%m%d-%H%M"
}

# Returns 0 if TARGET already contains every commit from SOURCE.
already_up_to_date() {
  git merge-base --is-ancestor "origin/${SOURCE_BRANCH}" "$1"
}

main() {
  install_askpass
  prepare_repo
  ensure_label "${SYNC_LABEL}" "#428BCA" "Automated main -> integration/ai-avcpps sync"
  ensure_label "${CONFLICT_LABEL}" "#DC143C" "Automated sync hit merge conflicts; Maintainer review required"

  if already_up_to_date "origin/${TARGET_BRANCH}"; then
    log "${TARGET_BRANCH} already contains ${SOURCE_BRANCH}. Nothing to do."
    exit 0
  fi

  local existing existing_iid existing_source branch
  existing="$(find_open_sync_mr || true)"
  existing_iid=""
  existing_source=""
  if [[ -n "${existing}" ]]; then
    existing_iid="$(jq -r '.iid' <<<"${existing}")"
    existing_source="$(jq -r '.source_branch' <<<"${existing}")"
    log "Reusing open sync merge request !${existing_iid} from ${existing_source}"
    branch="${existing_source}"
    git checkout -B "${branch}" "origin/${branch}"
  else
    branch="$(new_sync_branch_name)"
    log "Creating ${branch} from origin/${TARGET_BRANCH}"
    git checkout -B "${branch}" "origin/${TARGET_BRANCH}"
  fi

  if already_up_to_date HEAD; then
    log "Sync branch ${branch} already contains ${SOURCE_BRANCH}. Nothing to merge."
    exit 0
  fi

  local merge_msg
  merge_msg="Merge branch '${SOURCE_BRANCH}' into ${TARGET_BRANCH}

Automated non-destructive sync. See docs/branch-sync.md."

  if git merge --no-ff --no-edit "origin/${SOURCE_BRANCH}" -m "${merge_msg}"; then
    log "Merged ${SOURCE_BRANCH} into ${branch} locally; checking mergeability into ${TARGET_BRANCH}"
    if git merge-tree --write-tree "origin/${TARGET_BRANCH}" "${branch}" >/dev/null; then
      log "Clean merge of ${SOURCE_BRANCH} into ${TARGET_BRANCH} via ${branch}"
      git_push_branch "${branch}"
      upsert_mr "${branch}" "clean" "" "${existing_iid}" >/dev/null
      local iid
      iid="$(cat "${WORKDIR}/.mr_iid")"
      log "Merge request: ${CI_PROJECT_URL:-}/-/merge_requests/${iid}"
      if [[ -n "${existing_iid}" ]]; then
        remove_conflict_label "${iid}"
      fi
      enable_auto_merge "${iid}"
      exit 0
    fi
    log "Local merge of ${SOURCE_BRANCH} succeeded, but ${branch} still conflicts with ${TARGET_BRANCH}."
    conflicts="$(conflict_files_from_tree "origin/${TARGET_BRANCH}" "${branch}")"
    git_push_branch "${branch}"
    upsert_mr "${branch}" "conflict" "${conflicts}" "${existing_iid}" >/dev/null
    iid="$(cat "${WORKDIR}/.mr_iid")"
    log "Conflict merge request: ${CI_PROJECT_URL:-}/-/merge_requests/${iid}"
    log "Auto-merge was not enabled."
    exit 1
  fi

  local conflicts
  conflicts="$(conflict_file_list)"
  log "Merge conflict detected. Files:"
  log "${conflicts}"
  git merge --abort

  # Preferred conflict path: publish a main-based sync branch so GitLab shows
  # the conflicts on the MR, bots can push fixes, and a Maintainer merges.
  # When reusing an existing branch, do not rewrite history (no force-push).
  if [[ -z "${existing_iid}" ]]; then
    log "Recreating ${branch} from origin/${SOURCE_BRANCH} for a conflict MR"
    git checkout -B "${branch}" "origin/${SOURCE_BRANCH}"
    git_push_branch "${branch}"
  else
    log "Keeping existing sync branch ${branch} unchanged (no force-push)."
    log "Updated the open merge request with the current conflicting files."
  fi

  upsert_mr "${branch}" "conflict" "${conflicts}" "${existing_iid}" >/dev/null
  local iid
  iid="$(cat "${WORKDIR}/.mr_iid")"
  log "Conflict merge request: ${CI_PROJECT_URL:-}/-/merge_requests/${iid}"
  log "Auto-merge was not enabled."
  exit 1
}

main "$@"
