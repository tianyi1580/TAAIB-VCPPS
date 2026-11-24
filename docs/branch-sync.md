# One-way branch sync: `main` → `integration/ai-avcpps`

This repository keeps `main` as the production branch (CI deploys from it) and `integration/ai-avcpps` as a protected integration branch for Antigravity and Codex (`@taaibantigravity`, `@taaibcodex`). Both accounts have Developer access and work on the integration branch.

A scheduled GitLab CI job copies new commits from `main` into `integration/ai-avcpps` through a merge request. The job is non-destructive: it never force-pushes and never pushes directly to `main` or `integration/ai-avcpps`. Protected-branch permissions stay as they are.

## How it works

1. A pipeline schedule (or a manual “Run pipeline”) starts on `main` with `SYNC_MAIN_TO_INTEGRATION=1`.
2. The `sync-main-to-integration` job, running under the Maintainer project access token stored in `SYNC_BOT_TOKEN`, clones the repository and:
   - exits 0 if `integration/ai-avcpps` already contains `main`;
   - reuses an existing open sync merge request whose source branch starts with `sync/main-`, instead of opening a duplicate;
   - otherwise creates a new branch `sync/main-YYYYMMDD-HHMM` (Europe/Warsaw) from `integration/ai-avcpps` and runs `git merge --no-ff origin/main`.
3. On a clean merge it pushes the sync branch, opens or updates a merge request into `integration/ai-avcpps`, and sets **merge when the pipeline succeeds**.
4. On a conflict it aborts the merge, pushes a `main`-based sync branch (or leaves an existing sync branch untouched — no force-push), and opens or updates a merge request labelled `sync-conflict`. The description lists the conflicting files and assigns Maintainers. Auto-merge is not enabled.
5. Regression checks run as the `sync-regression-check` job on `sync/*` branches (compose config validation plus Python and Node syntax). There are no other automated test or lint jobs in this pipeline; the existing deploy jobs stay limited to `main` and are skipped when `SYNC_MAIN_TO_INTEGRATION=1`.

## Setup (Maintainer)

These steps are done once in the GitLab UI. Do not put the token in the repository, in this file, or in a merge request.

### 1. Create a project access token

In the project: **Settings → Access tokens**.

- Name: `sync-main-to-integration` (or similar)
- Role: **Maintainer**
- Scopes: `api` and `write_repository`
- Set an expiry and a reminder to rotate it

### 2. Store the token as a CI/CD variable

In the project: **Settings → CI/CD → Variables**.

- Key: `SYNC_BOT_TOKEN`
- Value: the token from step 1
- **Masked**: yes
- **Protected**: yes (the job only runs on protected `main`, so the value is available there)
- **Expand variable reference**: no

Protected variables are not exposed on unprotected branches such as `sync/*`. That is expected; the regression job does not need the token.

### 3. Confirm protected-branch permissions

Keep the current protected settings for `main` and `integration/ai-avcpps`. Do not grant Developer roles permission to push or merge those branches.

The token user must be allowed to **merge** into `integration/ai-avcpps` (normally already true if Maintainers may merge). If Allowed to merge is a named list, add the token user. The job never pushes directly to that branch, so Allowed to push can stay “No one” or “Maintainers” as it is today.

Developers, including the Antigravity and Codex service accounts, only need to push to unprotected `sync/*` branches to propose conflict resolutions.

### 4. Add a pipeline schedule

In the project: **CI/CD → Schedules → New schedule**.

- Description: `Sync main into integration/ai-avcpps`
- Interval: `0 6 * * *` (every day at 06:00)
- Timezone: `Europe/Warsaw`
- Target branch: `main`
- Variable: `SYNC_MAIN_TO_INTEGRATION` = `1`
- Active: yes

Normal pushes to `main` do not set this variable, so the sync job does not run on them and the deploy jobs still run as before. When the variable is set, deploy jobs are skipped so a daily sync cannot redeploy production.

### 5. Manual run

**CI/CD → Pipelines → Run pipeline**, branch `main`, add variable `SYNC_MAIN_TO_INTEGRATION=1`, and run. Use this after an urgent merge to `main` when you do not want to wait for the schedule.

The `sync-main-to-integration` job uses a generic `alpine` image and is not tagged for the application, database, or web-server runners. Enable GitLab shared runners (or add an untagged / general-purpose runner) if the job stays pending.

## Conflict handling

- The conflict merge request is labelled `sync-conflict` and assigned to Maintainers. It is not auto-merged.
- `@taaibantigravity` and `@taaibcodex` may push fixes onto the `sync/*` source branch. Do not force-push, and do not push to `integration/ai-avcpps`.
- A Maintainer reviews the resolution, waits for `sync-regression-check` (and any other pipeline jobs) to pass, and merges the merge request.
- If a later scheduled run finds that open sync merge request, it reuses it instead of opening another one.

## After a successful auto-merge

Nothing else is required. `integration/ai-avcpps` should contain the new `main` commits. The `sync/*` branch can be deleted later if it was not removed automatically.

If `SYNC_BOT_TOKEN` expires or auto-merge is refused (for example merge approvals or a tighter protected-branch rule), the merge request stays open for a Maintainer.
