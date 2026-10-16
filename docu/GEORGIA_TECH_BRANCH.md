# Georgia Tech collaboration branch

**Branch:** `georgia-tech/production`  
**Baseline:** keep current by merging `main` into this branch  
**Purpose:** shared codebase for the Georgia Tech team (Intelligence Layer and platform integration work).

## Checkout

```bash
git fetch origin
git checkout georgia-tech/production
```

## Do not use for new GT baseline

- **`intelligence-deploy-test`** — legacy Intelligence Layer branch; **left unchanged** on purpose. Do not delete or force-update; it is not the current production snapshot.

## Staying current (Georgia Tech)

Sync is **on the Georgia Tech side**. Merge current `main` into `georgia-tech/production` and push **this branch only**.

```bash
git fetch origin
git checkout georgia-tech/production
git merge origin/main
# resolve conflicts if any, keeping intentional GT changes
git push origin georgia-tech/production
```

- Aim for about **weekly**, and always before a handoff or review.
- Prefer building on **latest `main`**. A short fixed baseline is OK for a focused spike; merge `main` in before handoff.
- Do **not** recreate or delete this branch to “catch up” — that drops GT-only commits and any feature branches based on it.
- Do **not** push or merge to `main`. Tiemac reviews and merges into `main` only after assessing the work.
- If a merge conflict blocks you, ping Tiemac for help. Occasional one-off refresh help does not change the default: you own the sync.

## Production reference

Live deploys run from **`main`** via GitLab CI (`deploy-database`, `deploy-application`, `deploy-webserver`).
