#!/usr/bin/env python3
"""Reproduce source failure contracts through the existing Agentic authorities."""
from __future__ import annotations
import argparse
from datetime import datetime, timezone
import hashlib
import importlib.metadata
import json
import os
import re
from pathlib import Path
import subprocess
import sys
import xml.etree.ElementTree as ET

ROOT = Path(__file__).resolve().parents[2]
HERE = Path(__file__).resolve().parent
GROUPS = {
    'failures': ['scripts/source-failure-verification/tests'],
    'integrated': ['scripts/scoped-evidence-isolation/tests'],
    'answer-contracts': ['backend/tests/test_grounded_answer.py'],
    'erp-contracts': ['backend/tests/test_erp_source5.py'],
    'saved-descriptive': ['services/ws-b-knowledge-rag/tests/test_saved_run_descriptive.py'],
    'host-boundaries': ['services/ws-b-knowledge-rag/tests/test_legacy_query_authorization.py',
                        'services/ws-b-knowledge-rag/tests/test_documents_routes.py',
                        'services/five-source-workbench/tests/test_ws_a_security.py'],
    'agentic-replay': ['backend/tests/test_workbench_agentic_flow.py', '-k', 'replay or authorization or independently or failure or outage or missing or unbound or callback or policy_denial'],
    'erp-bindings': ['backend/tests/test_erp_source5.py', '-k',
                    'cross_tenant_missing_mapping or concurrent_bindings or discovery_precedes'],
}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--out-dir', type=Path, required=True)
    args = parser.parse_args()
    output = args.out_dir.resolve(); output.mkdir(parents=True, exist_ok=True)
    env = {k: v for k, v in os.environ.items() if not k.startswith(
        ('TAAIB_', 'WORKBENCH_', 'WS_A_', 'WS_B_', 'WS_C_', 'WS_D_', 'MONGO', 'QDRANT_', 'EMBEDDING', 'LLM_'))}
    env.update(PYTHONDONTWRITEBYTECODE='1', PYTHON_DOTENV_DISABLED='1', RUN_COMPUTE_EXECUTOR='thread',
        TAAIB_WORKBENCH_AUDIT_STORE='memory', TAAIB_ERP_ENABLED='false',
        PYTHONPATH=os.pathsep.join([str(ROOT), str(ROOT/'backend'), str(ROOT/'services/five-source-workbench/src'), str(ROOT/'services/ws-b-knowledge-rag')]))
    groups = []; cases = []
    def run(name, arguments):
        with (output/(name+'.log')).open('w') as log:
            result = subprocess.run([sys.executable, *arguments], cwd=ROOT, env=env, stdout=log, stderr=subprocess.STDOUT)
        return result.returncode
    for name, paths in GROUPS.items():
        xml = output/(name+'.xml')
        # Do not accept a prior report if collection or execution fails early.
        xml.unlink(missing_ok=True)
        code = run(name, ['-m', 'pytest', '-q', '--asyncio-mode=auto', '-o', 'junit_family=legacy',
                           '--junitxml='+str(xml), *paths])
        records = []
        if xml.exists():
            for case in ET.parse(xml).getroot().iter('testcase'):
                records.append({'group': name, 'name': case.attrib['name'],
                    'passed': not any(case.find(tag) is not None for tag in ('failure','error','skipped')),
                    'properties': {p.attrib['name']: p.attrib['value'] for p in case.findall('./properties/property')}})
        passed = code == 0 and bool(records) and all(c['passed'] for c in records)
        groups.append({'name': name, 'exit_code': code, 'cases': len(records), 'passed': passed,
                       'arguments': paths})
        cases.extend(records)
        print(f'{name}: {"PASS" if passed else "FAIL"} ({len(records)} cases)', flush=True)
    # ws-d is a package with its own pinned dependency contract; use its unittest entry point.
    for name, arguments in [
        ('document-repository', ['-m','unittest','discover','-s','services/ws-d-knowledge-rag/tests','-v']),
        ('fixture-integrity', ['scripts/rag_fixtures/verify_synthetic_corpus.py']),
        ('legacy-goldens', ['scripts/track1-regression/run.py']),
    ]:
        code = run(name, arguments)
        count = None
        if name == 'document-repository':
            match = re.search(r'Ran (\d+) tests?', (output/(name+'.log')).read_text())
            count = int(match[1]) if match else 0
        skipped = name == 'document-repository' and bool(re.search(r'skipped[= ]+[1-9]', (output/(name+'.log')).read_text()))
        ok = code == 0 and (count is None or count > 0) and not skipped
        groups.append({'name': name, 'exit_code': code, 'passed': ok, 'cases': count, 'arguments': arguments})
        print(f'{name}: {"PASS" if ok else "FAIL"}', flush=True)
    canaries = [c for c in cases if c['group'] == 'integrated' and c['name'].startswith(
        'test_canary_positive_then_foreign_context_has_no_evidence_or_model_call[')]
    passed = all(g['passed'] for g in groups) and len(canaries) == 6 and all(c['passed'] for c in canaries)
    files = [p for p in HERE.rglob('*') if p.is_file() and '__pycache__' not in p.parts]
    for folder in ['backend/app', 'services/ws-b-knowledge-rag', 'services/ws-d-knowledge-rag',
                   'services/five-source-workbench/src', 'services/five-source-workbench/tests',
                   'backend/tests', 'scripts/track1-regression', 'frontend/src/modules/five-source-workbench', 'frontend/tests', 'services/rag-ingest/fixtures/synthetic']:
        files.extend(p for p in (ROOT/folder).rglob('*') if p.is_file() and '__pycache__' not in p.parts)
    files.extend(p for p in (ROOT/'scripts/scoped-evidence-isolation').rglob('*') if p.is_file() and '__pycache__' not in p.parts)
    files += [ROOT/'frontend/package.json', ROOT/'frontend/package-lock.json', ROOT/'.gitlab-ci.yml', ROOT/'scripts/rag_fixtures/verify_synthetic_corpus.py']
    manifest = {str(p.relative_to(ROOT)):hashlib.sha256(p.read_bytes()).hexdigest() for p in sorted(set(files))}
    report = {'passed': passed, 'timestamp_utc': datetime.now(timezone.utc).isoformat(),
        'git_commit': subprocess.check_output(['git','rev-parse','HEAD'],cwd=ROOT,text=True).strip(),
        'git_status': subprocess.check_output(['git','status','--porcelain'],cwd=ROOT,text=True).splitlines(),
        'versions': {name:importlib.metadata.version(name) for name in
                     ['pytest','httpx','pydantic','qdrant-client','mongomock','pypdf']},
        'python': sys.version.split()[0], 'groups': groups, 'directed_canaries': canaries, 'cases': cases,
        'source_sha256': manifest,
        'environment': {'identity':'synthetic ws-a transport', 'vector_store':'native Qdrant Local in memory',
            'mongo':'mongomock', 'embeddings':'orthogonal fixture vectors; not semantic retrieval quality',
            'model':'test callable and actual LLM client over synthetic HTTP responses', 'erp':'synthetic Source-5 HTTP transport',
            'files':'original repository synthetic PDF fixtures; hash checked by actual file route',
            'runtime':'actual FastAPI ws-b/ws-c/ws-d routes through ASGI/TestClient; no deployed ingress'},
        'limits': ['No client environment or real Mongo/Qdrant server acceptance',
                  'No real embedding-model recall measurement', 'Replay memory lifetime only; no durable restart/TTL proof',
                  'No live ERP diagnostics, no deployed gateway or browser acceptance',
                  'Existing SOURCE_UNAVAILABLE denotes unbound sources; SOURCE_CALL_FAILED plus trace retains transport/ERP error details',
                  'Unowned selected file context is 403; unknown/foreign document inside authorized context is 404']}
    examples = [json.loads(c['properties']['api_response']) for c in cases if 'api_response' in c['properties']]
    (output/'api-responses.json').write_text(json.dumps(examples,indent=2)+'\n')
    report['failure_contracts'] = [json.loads(c['properties']['failure_contract']) for c in cases if 'failure_contract' in c['properties']]
    examples = [{'name':c['name'], 'response':json.loads(c['properties']['api_response'])}
                for c in cases if 'api_response' in c['properties']]
    (output/'api-responses.json').write_text(json.dumps(examples,indent=2)+'\n')
    covered = {c.get('source') for c in report['failure_contracts']}
    passed = passed and set('ATDRE').issubset(covered) and len(examples) > 0
    report['passed'] = passed
    (output/'report.json').write_text(json.dumps(report,indent=2)+'\n')
    lines = ['# Source failure verification report', '', 'Result: '+('PASS' if passed else 'FAIL'),
        '', 'Artifact: `'+report['git_commit']+'` (see JSON status and source manifest).',
        '', '| Check group | Result |', '| --- | --- |']
    lines.extend('| '+g['name']+' | '+('PASS' if g['passed'] else 'FAIL')+' |' for g in groups)
    lines += ['', f'Directed canaries: {sum(c["passed"] for c in canaries)}/6; each includes an own-scope positive control.',
              '', '## Environment', '']
    lines.extend('- '+k+': '+v for k,v in report['environment'].items())
    lines += ['', '## Limits', '']; lines.extend('- '+item for item in report['limits'])
    (output/'report.md').write_text('\n'.join(lines)+'\n')
    return 0 if passed else 1


if __name__ == '__main__':
    raise SystemExit(main())
