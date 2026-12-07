#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/../backend"
python -m pip install -e '.[test]'
pytest -q
python scripts/run_question_matrix.py --out-dir build/regression/matrix
python scripts/run_question_matrix.py --execute --case Q001 --case Q006 --case Q093 --case Q010 --case Q099 --out-dir build/regression/demo
python scripts/run_failure_permutations.py --out-dir build/regression/failures
