# CP12.2 host install notes (files-only staging)

Nothing in this tree is started by GitLab CI. Branch `cp12.2-staging` does not deploy.
Calculator files are already on the branch (`calculator/` at 70daa0a). This document
covers batch 2 (palettes, hooks, UI, calculator client).

## Layout

| Repo path | Purpose |
|---|---|
| `calculator/` | Batch 1: Python service 0.7.2 and unused `compose.calculator.yml` |
| `nodered/cp122/palettes/` | New WP03–WP08/foundation palettes (disabled) plus recovered Group 2 copies |
| `nodered/cp122/settings-hooks.candidate.js` | Host hooks; **not** loaded until settings.js requires it |
| `nodered/cp122/ui/` | Candidate `.mjs` modules + `SCRIPT_TAGS.md` |
| `nodered/cp122/calculator-client.js` | Node-RED HMAC client; reads `process.env.CALCULATOR_HMAC` |

Do not replace `nodered/settings.js`, `nodered/flows.json`, live `index.html`/`index.js`,
`docker-compose.yml`, `overrides/**` or `.gitlab-ci.yml` as part of this batch.

## Ordered host steps (later — not this commit)

1. **Backups** already exist from 2026-11-09 (Europe/Warsaw) at `/root/cp121-backup` on .82 and .83. Refresh only if the live system changed since then.
2. **Commit this batch** onto `cp12.2-staging`. No CI deploy. No live effect.
3. **Calculator container** (batch 1, later): put `CALCULATOR_HMAC` in the .82 server `.env` (already the planned secret source), pin `TAAIB_APPROVED_PYTHON_BASE_DIGEST`, and start only with an extra `-f calculator/compose.calculator.yml` that CI does not use yet. See `calculator/README.md` (Host setup on .82).
4. **Palettes on .82** (container `nodered`, install into `/data/node_modules`): install the **new** packages (foundation, wp03 tgz, wp04–wp08, optional group2-promotion). Do **not** reinstall addendum2-import 0.5.0. For group2-engine 0.6.0, optionally replace only `code/integrations/group2/ui/host-service.js` after backing it up. Then `docker restart nodered`. Nodes stay disabled until placed with `enabled: true`.
5. **Settings hooks** (.82): add one line at the end of `nodered/settings.js`:
   `require('./cp122/settings-hooks.candidate.js')(module.exports);`
   `settings.js` is bind-mounted, so also `docker restart nodered` (compose `up -d` will not reload it). Rollback: remove the line, restart. Missing stores/probes fail closed.
6. **UI** (.82 named volume `/data`): `docker cp` the `.mjs` files into `/data/uibuilder/plc-logic/src/` and `/data/uibuilder/dashboard/src/`. Paste the exact `<script type="module">` lines from `nodered/cp122/ui/SCRIPT_TAGS.md` before `</body>`. Do not overwrite `index.js`/`index.html`. No Node-RED restart required for static UI (browser refresh). Rollback: remove the tags and the copied files.
7. **Calculator client env** (later, do not edit compose in this batch): the nodered service will need `CALCULATOR_HMAC` (same value as the calculator container) and should reach `http://taaib-calculator:8788/` on `taaib-vcpps_default`. `createHostCalculatorClient()` in `nodered/cp122/calculator-client.js` reads that env.
8. **Gateway nodes**: add the seven disabled readiness nodes (or use a review-only staged flow) only after palettes are installed. Do not replace `flows.json` wholesale.
9. **Startup dashboard**: Discover → register approved aliases → save an inactive candidate only.
10. **G0–G8** on non-live fixtures first. Do not activate advanced mode.
11. **Rollback rehearsal** from the 2026-11-09 backups before any activation.

## Open issues for Michael

1. Mongo on .83 is still standalone. Advanced transactional writes remain BLOCKED. We will not convert it to a replica set without a separate approved window.
2. Spark reuse is still not turnkey (default calculator image has no `spark-submit`). Python-only first; Spark stays `TAAIB_SPARK_ENABLED=false`.
3. Package gateways require `resolveTarget === actor.clientId` and then use that value as `_socketId`. On our host that drops replies. Our shipped copies of foundation/WP04–WP07 plus `settings-hooks.candidate.js` use the verified `msg._socketId` instead. Please confirm or change the upstream contract.
4. Live `index.js` / `index.html` in the `/data` volume will not match the package’s frozen Marek hashes (`GROUP2_SOURCE_DRIFT`). We will not overwrite those files.
5. The official stager expects `code/flows.json` + `code/endpoints/...`, not our GitLab `nodered/` layout.
6. Host stores, evidence readers, writer selection, eight consumer contracts, and Keycloak/AAS/Timescale profiles are still unmapped. Missing hooks fail closed.
7. G0–G8 and the 40 industrial cases need independently signed real-host evidence (22 cases are only partial even offline). The four Addendum 2 XLSX workbooks are not in the ZIP.
8. Foundation requires `actor.role` in `super_admin` or `role:tenant_admin`. That must match what our existing `taaibAddendumResolveActor` actually returns.
