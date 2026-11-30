# Cumulative checkpoints — development safety net, NOT phased implementation

Each checkpoint produces an immutable ZIP and SHA-256 digest. The next checkpoint begins from the tested contents of the previous archive. Every checkpoint is saved with tests, build evidence, source manifest, and recovery pointers. The final ZIP includes all work as **one integrated capability**, not separate deployment phases.

- **CP01 — COMPLETE**: versioned package skeleton, real disabled-by-default Node-RED custom node, fail-closed security contract, canonical baseline model, lifecycle, basic scan, tests, requirements traceability.
- **CP02 — COMPLETE**: canonical model + rule compiler: symbolic threshold and IF/ELSE-IF/ELSE tree, typed analog/percentage/setpoint commands, inter-PLC state, cross-area references, semantic validation and inspector. Runtime slew/derating effects follow in CP03.
- **CP03 — COMPLETE**: deterministic execution cycle, command arbitration, process/resource models, BP/AMBP with reproducible failures and repair, timing/latches, operational causality.
- **CP04 — COMPLETE**: same-scan productive/derived SKU DAG, explicit unit conversion and allocation, full-scan replay journal, opt-in atomic local checkpoint recovery, bounded telemetry outbox and host durable-writer contract; cross-industry fixtures.
- **CP05 — COMPLETE**: all five fully wired Node-RED UI Builder views, matching approved wireframes, additive tab mount, host message adapter, security and controls.
- **CP06 — PLANNED**: integration package, disabled-by-default import flows, installer/rollback, end-to-end scenarios, benchmark and regression harness, final ZIP + SHA-256 + handoff guide.

This sequence is for **build/test checkpoints only**. Operational release remains single-go and contingent on complete acceptance. Dependencies may move between checkpoints if needed, but no incomplete Group 2 release is authorized.

## Resuming after a session timeout

1. Locate the newest `TAAIB-vCPPS-Group2-Engine-Seed-CPxx.zip` and its `.sha256`, along with `CPxx_BUILD_STATE.json` and `CPxx_TEST_REPORT.txt`.
2. Verify SHA-256 of archive; extract to a clean working directory.
3. Run `npm test` and `npm run smoke` using Node.js 20+.
4. Verify source file integrity against embedded `checkpoints/CPxx_MANIFEST.sha256` (manifest enumerates tracked files and excludes itself).
5. Continue only from that verified checkpoint. Do not replace existing Node-RED baseline files.

**CP01 recovery pointer:** `/mnt/data/TAAIB-vCPPS-Group2-Engine-Seed-CP01.zip` and `/mnt/data/TAAIB-vCPPS-Group2-Engine-Seed-CP01.sha256`.

**CP02 recovery pointer:** `/mnt/data/TAAIB-vCPPS-Group2-Engine-Seed-CP02.zip` and `/mnt/data/TAAIB-vCPPS-Group2-Engine-Seed-CP02.sha256`.

Verify CP02 SHA-256, extract in a clean location, run `sha256sum -c checkpoints/CP02_MANIFEST.sha256`, then `npm run check`. The CP01 manifest is preserved as historical proof of its immutable archived baseline; use CP02 manifest to verify CP02 source after modification. Do not treat CP02 as an independently deployable stage.


**CP03 recovery pointer:** `/mnt/data/TAAIB-vCPPS-Group2-Engine-Seed-CP03.zip` and `.sha256`. CP03 builds on the verified CP02 ZIP (`acb311eff5840eb32a7eb81ef17d2059a2cdf334b24433bfa7ea3ff391b01bc4`) rather than the loose workspace copy. Verify CP03 archive hash and `checkpoints/CP03_MANIFEST.sha256`, extract to a clean directory and run `npm run check` before CP04. The manifest excludes itself and the build-state/report files created after it only when expressly documented; do not skip verification.


**CP04 recovery pointer:** `/mnt/data/TAAIB-vCPPS-Group2-Engine-Seed-CP04.zip` and matching `.sha256`. Verify the outer archive digest, then extract into a clean directory and run `sha256sum -c checkpoints/CP04_MANIFEST.sha256` and `npm run check`. Use the CP04 manifest to validate CP04; archived CP01–CP03 manifests are preserved as evidence of their respective immutable older archives and are *not* current-source hashes. CP04 is NOT an independent deployment.


**CP05 recovery pointer:** `/mnt/data/TAAIB-vCPPS-Group2-Engine-Seed-CP05.zip` with matching `.sha256`. Verify the archive digest, extract to a clean directory, run `sha256sum -c checkpoints/CP05_MANIFEST.sha256`, then `npm run check` (including all 82 tests and all five smoke scripts). Inherited source tests must remain unchanged. CP05 UI host integration must not be confused with deployment of the standalone test preview. Resume CP06 only after explicit user approval.

## CP06 FINAL recovery / release

Authoritative integrated FINAL ZIP: `TAAIB-vCPPS-Group2-Execution-Engine-NodeRED-UIBuilder-v1.0.0-FINAL.zip` (parent `/mnt/data`). Verify its companion `.sha256` file and inside `checkpoints/CP06_MANIFEST.sha256`; run `npm run check` and `npm run bench:cp06` from a clean extracted directory. Source checkpoint ZIP CP05 remains immutable. The final developer handoff is `docs/CP06_FINAL_MAREK_HANDOFF.md` and host sign-off checklist `docs/CP06_RELEASE_GATES_AND_ROLLBACK.md`. All checkpoints CP01–CP06 were engineering/recovery milestones and not phased production deployment. Actual host golden regression and live UI Builder acceptance remain required before production activation.
