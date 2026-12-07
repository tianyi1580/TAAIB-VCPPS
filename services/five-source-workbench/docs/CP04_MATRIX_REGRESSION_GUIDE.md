# CP04 — Version 2 Standardization Matrix & Regression Toolkit

## Purpose

Checkpoint 04 turns the Version 2 deck's 100-question matrix into executable development evidence. The matrix is intentionally treated the same way the deck describes it: **a test and training instrument for source orchestration, not a chatbot script and not a replacement Director**.

The current deployed Director remains authoritative. The matrix supplies starting expectations for A/T/D/R/E selection. A deployed Director may legitimately differ when the difference is deterministic, reason-coded, governed and documented. The remote regression mode therefore supports explicit review waivers rather than encouraging students to hard-code the deck into production routing logic.

## What is included

### Machine-readable question matrix

`backend/src/taaib_workbench/regression/data/question_matrix_v2.json`

The file contains exactly Q001–Q100 from the Version 2 development deck with:

- category;
- persona;
- exact representative question;
- expected A/T/D/R/E starting profile;
- selection rationale;
- source deck slide number.

A mirrored copy is under `testdata/question_matrix_v2.json` for non-Python consumers.

The extractor used to create it is `tools/extract_v2_question_matrix.py`. The extractor is a maintainer tool and requires `python-pptx`; the runtime seed does not.

### Deterministic matrix Director

`taaib_workbench.regression.director.MatrixFixtureDirector`

This class exists only to isolate and test the rest of the workbench when the actual Director is not being exercised. It converts a matrix expectation into a normal `SourcePlan` and accounts for all five sources. **Never mount this fixture as the production Director.**

### Deterministic source simulators

`taaib_workbench.regression.simulation.DeterministicSourceAdapter`

Every A/T/D/R/E source can be forced into controlled behaviors:

- success;
- no scoped data;
- unavailable;
- source error;
- stale evidence;
- slow response.

Mechanical source policy can separately disable a source, impose a freshness threshold or redact configured fields. This lets students prove the workbench's partial-evidence and governance behavior without deliberately breaking real plant or ERP integrations.

### Failure-permutation catalog

`testdata/failure_scenarios_v1.json`

The seed includes deterministic acceptance cases for:

- Telemetry unavailable;
- Descriptive AI/GRASP failure;
- RAG Documents no-data;
- ERP policy block;
- ERP stale evidence;
- ERP field redaction;
- RAG stale evidence.

Each case defines expected sufficiency, gap codes, policy reason codes and source lifecycle states.

### Selection-waiver mechanism

`testdata/selection_waivers.example.json`

A remote/deployed Director can intentionally differ from the starting source profile. A waiver must state:

- case ID;
- the accepted alternate source set;
- a concrete rationale;
- reviewer/owner;
- optional expiry.

The runner reports `PASS_WITH_WAIVER`; it never silently treats a difference as success.

## Running the matrix locally

From `backend/` after installing the seed in the students' Python environment:

```bash
python -m pip install -e '.[test]'
python scripts/run_question_matrix.py --out-dir regression-output
```

This performs plan-only validation across all 100 rows against the deterministic fixture and should produce 100 passes.

To exercise actual adapter execution for the five production-demo paths:

```bash
python scripts/run_question_matrix.py \
  --execute \
  --case Q001 --case Q006 --case Q093 --case Q010 --case Q099 \
  --out-dir regression-output/demo
```

To run deterministic failure permutations:

```bash
python scripts/run_failure_permutations.py --out-dir regression-output/failures
```

## Running against the deployed workbench

The harness can call the already-mounted workbench API rather than importing its Director:

```bash
export TAAIB_TEST_TOKEN='obtain-through-your-existing-approved-auth-flow'
python scripts/run_question_matrix.py \
  --mode http \
  --base-url https://your-existing-intelligence-layer-host \
  --api-prefix /api/intelligence \
  --token-env TAAIB_TEST_TOKEN \
  --out-dir regression-output/deployed
```

Do not put bearer tokens, client secrets or connection strings in fixtures, command-line history or generated reports. The runner accepts a token via an environment variable for this reason.

Use `--execute` only in a controlled test tenant/vCPPS context after confirming that every bound capability is read-oriented and safe. The seed does not add plant-control or ERP-write actions.

## Reports

Every matrix run can emit:

- JSON — full machine-readable evidence;
- CSV — compact review/export format;
- Markdown — human review summary;
- JUnit XML — CI/test reporting.

A failed or errored case produces a non-zero process exit code.

## Source-selection semantics

The default acceptance assertion is **set equality** between the row's starting expectation and the source set selected by the Director. This is intentionally strict for the fixture Director because it proves the dataset and harness.

For the deployed Director:

1. run plan-only first;
2. review differences;
3. confirm the deployed reason codes/rationale are visible and defensible;
4. correct the Director if the difference is a defect; or
5. add a narrowly scoped documented waiver if the difference is intentional.

Do not modify the matrix merely to make a failing implementation pass.

## Relationship to the seven-module architecture

The regression toolkit does not change the architecture:

- **Director** still selects sources;
- **Helpers / source adapters** invoke selected capabilities;
- **Helpers_Utils / source services** normalize and mechanically govern evidence;
- **Buckets** retain evidence handles;
- **Booster** builds the grounded evidence packet;
- **Enforcement** remains final semantic/safety authority;
- **StoryGame / answer path** communicates the governed result.

The harness verifies the observable contracts around those existing modules.

## Acceptance evidence to retain

For formal handoff, keep the generated report set for the accepted release alongside:

- source code commit/release ID;
- matrix version;
- workbench service/UI versions;
- documented waivers;
- failure-permutation report;
- production-demo report;
- known limitations.

That creates a repeatable baseline for the next student or industrial development team.
