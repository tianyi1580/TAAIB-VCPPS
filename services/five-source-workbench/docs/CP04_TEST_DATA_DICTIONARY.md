# CP04 — Regression Data Dictionary

## `question_matrix_v2.json`

| Field | Meaning |
|---|---|
| `id` | Stable matrix ID Q001–Q100. |
| `category` | Operational/business category shown in the Version 2 deck. |
| `persona` | Representative user persona. |
| `question` | Representative industrial question from the deck. |
| `expected_sources` | Starting A/T/D/R/E source combination. |
| `selection_rationale` | Structured rationale shown in the deck. |
| `deck_slide` | Physical PowerPoint slide containing the row. |

`expected_sources` is an **acceptance expectation**, not an instruction to bypass the Director.

## `failure_scenarios_v1.json`

| Field | Meaning |
|---|---|
| `scenario` | Deterministic simulator configuration name. |
| `case_id` | Matrix row whose expected sources include the dependency being perturbed. |
| `expected_sufficiency` | Expected workbench mechanical evidence sufficiency. |
| `expected_gap_codes` | Gap codes that must be visible. |
| `expected_policy_reason_codes` | Mechanical policy events that must be visible. |
| `expected_source_states` | Expected post-invocation lifecycle state for specified sources. |
| `note` | Human acceptance purpose. |

## `production_demo_fixtures_v1.json`

Five representative paths are retained:

- manual/procedure lookup;
- current condition;
- root cause;
- business consequence;
- high-stakes approval.

The frontend exports the same representative catalog through `WORKBENCH_DEMO_FIXTURES` for development/demo use.
