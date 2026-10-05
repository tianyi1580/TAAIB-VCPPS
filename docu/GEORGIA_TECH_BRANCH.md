# Georgia Tech collaboration branch

**Branch:** `georgia-tech/production`  
**Baseline:** current production (`main` at branch creation time)  
**Purpose:** shared codebase for the Georgia Tech team (Intelligence Layer and platform integration work).

## Checkout

```bash
git fetch origin
git checkout georgia-tech/production
```

## Do not use for new GT baseline

- **`intelligence-deploy-test`** — legacy Intelligence Layer branch; **left unchanged** on purpose. Do not delete or force-update; it is not the current production snapshot.

## Staying current

When Tiemac refreshes the GT baseline from production, `georgia-tech/production` will be fast-forwarded or recreated from `main`. Pull before starting new work.

## Production reference

Live deploys run from **`main`** via GitLab CI (`deploy-database`, `deploy-application`, `deploy-webserver`).
