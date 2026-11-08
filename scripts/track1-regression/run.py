"""Offline golden responses for unchanged legacy routes; never contacts a client service."""
from __future__ import annotations
import argparse
from contextlib import ExitStack, redirect_stdout
from datetime import datetime, timezone
import difflib
import importlib
import importlib.util
import io
import json
import os
from pathlib import Path
import socket
import sys
from unittest.mock import patch
import uuid

sys.dont_write_bytecode = True
os.environ['PYTHON_DOTENV_DISABLED'] = '1'

ROOT = Path(__file__).resolve().parents[2]
HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(ROOT / 'backend'))
# ws-c mounts the Workbench at import time, so its package must be importable too.
sys.path.insert(1, str(ROOT / 'services/five-source-workbench/src'))


def load(name, path, package=False):
    spec = importlib.util.spec_from_file_location(name, path, submodule_search_locations=[str(path.parent)] if package else None)
    module = importlib.util.module_from_spec(spec)
    sys.modules[name] = module
    spec.loader.exec_module(module)
    return module


class FixedDatetime(datetime):
    @classmethod
    def now(cls, tz=None):
        value = cls(2026, 10, 24, 12, 0, 0, tzinfo=timezone.utc)
        return value.astimezone(tz) if tz else value.replace(tzinfo=None)

    @classmethod
    def utcnow(cls):
        return cls(2026, 10, 24, 12, 0, 0)


def capture():
    from fastapi.testclient import TestClient
    load('track1_wsd', ROOT / 'services/ws-d-knowledge-rag/__init__.py', True)
    ws_d = importlib.import_module('track1_wsd.app')
    ws_b = load('track1_wsb', ROOT / 'services/ws-b-knowledge-rag/app.py')
    ws_c = load('track1_wsc', ROOT / 'services/ws-c-agentic-orchestration/app.py')
    from app.agentic_service import AgenticService
    cases = json.loads((HERE / 'requests.json').read_text())
    records = []
    with ExitStack() as stack:
        stack.enter_context(patch.object(socket.socket, 'connect', side_effect=AssertionError('Offline regression forbids outbound network')))
        stack.enter_context(patch.object(AgenticService, '_call_llm', side_effect=RuntimeError('OFFLINE_LLM_UNAVAILABLE')))
        stack.enter_context(patch.object(ws_b, 'TRUST_GATEWAY_IDENTITY_HEADERS', True))
        stack.enter_context(patch.object(ws_c, 'TRUST_GATEWAY_IDENTITY_HEADERS', True))
        for name, module in list(sys.modules.items()):
            if name.startswith(('app.agentic', 'app.rag.', 'track1_wsd')) and getattr(module, 'datetime', None) is datetime:
                stack.enter_context(patch.object(module, 'datetime', FixedDatetime))
        dc = stack.enter_context(TestClient(ws_d.app))

        def local_runtime(method, path, payload=None):
            response = dc.request(method, path, json=payload)
            response.raise_for_status()
            return response.json()

        stack.enter_context(patch.object(ws_b, '_http_json', side_effect=local_runtime))
        bc = stack.enter_context(TestClient(ws_b.app))
        cc = stack.enter_context(TestClient(ws_c.app))
        for case in cases:
            count = iter(range(1, 10000))
            with patch.object(uuid, 'uuid4', side_effect=lambda: uuid.UUID(int=next(count))), redirect_stdout(io.StringIO()):
                # Reset mutable stores between cases; exercise the real services/orchestrators.
                ws_d.orchestrator = ws_d.RAGOrchestrator()
                ws_c.service = AgenticService()
                response = (bc if case['service'] == 'ws-b' else cc).post(case['path'], json=case['request'], headers=case['headers'])
            records.append({'case': case['name'], 'status': response.status_code, 'response': response.json()})
    return {'mode': 'offline-real-routes-mock-document-repository-llm-down', 'cases': records}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--record', action='store_true', help='Intentionally replace reviewed local golden responses')
    args = parser.parse_args()
    actual = json.dumps(capture(), indent=2, sort_keys=True) + '\n'
    golden = HERE / 'golden.json'
    if args.record:
        golden.write_text(actual)
        print(f'Recorded {len(json.loads(actual)["cases"])} offline cases in {golden}')
    elif golden.read_text() != actual:
        print(''.join(difflib.unified_diff(golden.read_text().splitlines(True), actual.splitlines(True), fromfile='golden', tofile='actual')))
        raise SystemExit(1)
    else:
        print(f'PASS: {len(json.loads(actual)["cases"])} offline legacy route responses match golden.json')

if __name__ == '__main__':
    main()
