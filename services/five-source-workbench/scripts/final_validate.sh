#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
BACKEND="$ROOT/backend"
TMPBASE="${TMPDIR:-/tmp}/taaib_five_source_final_validation"
rm -rf "$TMPBASE"
mkdir -p "$TMPBASE/matrix" "$TMPBASE/failure" "$TMPBASE/wheels" "$TMPBASE/install"

step() { printf '\n===== %s =====\n' "$1"; }

step "Python compile"
(cd "$BACKEND" && python -m compileall -q src)
echo "PASS python compile"

step "Backend pytest"
(cd "$BACKEND" && PYTHONPATH=src pytest -q)

step "Frontend static validation"
python "$ROOT/scripts/validate_frontend_seed.py"

step "Frontend extracted TypeScript strict validation"
bash "$ROOT/scripts/validate_frontend_types.sh"

step "Integration smoke"
(cd "$BACKEND" && PYTHONPATH=src python scripts/run_integration_smoke.py)

step "Seed-specific security/hygiene audit"
python "$ROOT/scripts/security_audit.py"

step "Version 2 Q001-Q100 plan regression"
(cd "$BACKEND" && PYTHONPATH=src python scripts/run_question_matrix.py \
  --mode fixture --out-dir "$TMPBASE/matrix")

step "Representative execute paths"
(cd "$BACKEND" && PYTHONPATH=src python scripts/run_question_matrix.py \
  --mode fixture --execute \
  --case Q001 --case Q006 --case Q093 --case Q010 --case Q099 \
  --out-dir "$TMPBASE/matrix")

step "Failure/partial-evidence permutations"
(cd "$BACKEND" && PYTHONPATH=src python scripts/run_failure_permutations.py \
  --out-dir "$TMPBASE/failure")

step "Packaged matrix copies"
python - "$ROOT" <<'PY'
import hashlib, json, sys
from pathlib import Path
root=Path(sys.argv[1])
a=root/'testdata/question_matrix_v2.json'
b=root/'backend/src/taaib_workbench/regression/data/question_matrix_v2.json'
ba=a.read_bytes(); bb=b.read_bytes()
assert ba == bb, 'matrix copies differ'
data=json.loads(ba)
assert len(data['questions']) == 100
print('PASS matrix copies identical; rows=100 sha256='+hashlib.sha256(ba).hexdigest())
PY

step "Python wheel build"
(cd "$BACKEND" && python -m pip wheel . --no-build-isolation --no-deps -w "$TMPBASE/wheels")

step "Wheel install/import smoke"
python -m pip install --no-deps --target "$TMPBASE/install" "$TMPBASE"/wheels/*.whl
PYTHONPATH="$TMPBASE/install" python - <<'PY'
from taaib_workbench.regression.matrix import load_question_matrix
from taaib_workbench.core.source_registry import SourceRegistry
m=load_question_matrix()
assert len(m.questions)==100
assert len(SourceRegistry().list())==5
print('PASS wheel import smoke')
PY

step "Release validation complete"
echo "ALL CP05 FINAL VALIDATION STEPS PASSED"
