#!/usr/bin/env python3
"""Compare actual ws-c source selection with the matrix; availability is synthetic."""
import argparse
import asyncio
import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT))
sys.path.insert(1, str(ROOT / "services/five-source-workbench/src"))
sys.dont_write_bytecode = True
from backend.app.agentic_service import AgenticService
from taaib_workbench.regression.matrix import load_question_matrix
from taaib_workbench.domain.models import QueryRequest, ContextSpine, SourceAvailability
from taaib_workbench.domain.enums import SourceCode

async def run(out):
    service = AgenticService()
    rows = []
    for row in load_question_matrix():
        plan = await service.director.plan_sources(QueryRequest(question=row.question,
            context=ContextSpine(tenant_id='synthetic-tenant', vcpps_id='synthetic-line')),
            [SourceAvailability(source=s, available=True, configured=True, eligible='eligible') for s in SourceCode])
        actual = {decision.source for decision in plan.decisions if decision.selected}
        rows.append({'id': row.id, 'question': row.question,
            'actual': sorted(s.value for s in actual), 'expected': sorted(s.value for s in row.expected_set),
            'passed': actual == row.expected_set, 'plan': plan.model_dump(mode='json')})
    report = {'mode': 'actual-ws-c-director-synthetic-availability', 'passed': sum(row['passed'] for row in rows),
              'total': len(rows), 'rows': rows}
    out.mkdir(parents=True, exist_ok=True)
    (out / 'director-matrix.json').write_text(json.dumps(report, indent=2) + '\n')
    (out / 'director-matrix.md').write_text(f"# Actual ws-c Director\n\n{report['passed']}/{len(rows)} source sets agree. "
        "Availability is synthetic; this is not source execution or deployed acceptance.\n")
    print(f"Actual ws-c Director: {report['passed']}/{len(rows)}")
    return 0 if report['passed'] == len(rows) else 2

if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--out-dir', type=Path, default=Path('regression-output/director'))
    raise SystemExit(asyncio.run(run(parser.parse_args().out_dir)))
