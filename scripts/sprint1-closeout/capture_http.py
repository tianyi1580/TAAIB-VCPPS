"""Capture real isolated local HTTP services, with synthetic inputs and no external LLM."""
from __future__ import annotations
import argparse
import difflib
from datetime import datetime, timezone
import json
from pathlib import Path
import re
import time
from urllib.error import HTTPError, URLError
from urllib.request import Request, urlopen


def call(base, path, payload=None, headers=None):
    request = Request(base + path, method='POST' if payload is not None else 'GET',
                      data=json.dumps(payload).encode() if payload is not None else None,
                      headers={'Content-Type': 'application/json', **(headers or {})})
    try:
        with urlopen(request, timeout=15) as result:
            return result.status, json.loads(result.read())
    except HTTPError as error:
        return error.code, json.loads(error.read())


def strings(value):
    if isinstance(value, str):
        yield value
    elif isinstance(value, dict):
        for item in value.values():
            yield from strings(item)
    elif isinstance(value, list):
        for item in value:
            yield from strings(item)


def normalize(value, fixed_strings, key=''):
    if isinstance(value, dict):
        return {k: normalize(v, fixed_strings, k) for k, v in value.items()}
    if isinstance(value, list):
        return [normalize(v, fixed_strings, key) for v in value]
    if isinstance(value, str) and value not in fixed_strings:
        value = re.sub(r'[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}', '<generated-uuid>', value)
        value = re.sub(r'\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?(?:Z|[+-]\d\d:\d\d)?', '<generated-time>', value)
        value = re.sub(r'0x[0-9a-fA-F]+', '<memory-address>', value)
    if key in {'processing_time_ms', 'latency_ms', 'duration_ms'}:
        return '<measured-duration>'
    return value


def main():
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument('--requests', required=True)
    ap.add_argument('--out', required=True)
    ap.add_argument('--compare')
    args = ap.parse_args()
    output = Path(args.out)
    if output.exists():
        raise SystemExit('Use a fresh HTTP evidence filename')
    bases = {'ws-b': 'http://ws-b:8001', 'ws-c': 'http://ws-c:8002', 'ws-d': 'http://ws-d:9000'}
    for name, base in bases.items():
        for attempt in range(30):
            try:
                status, _ = call(base, '/ready')
                if status == 200:
                    break
            except (URLError, TimeoutError):
                pass
            time.sleep(0.5)
        else:
            raise SystemExit(f'Local {name} not ready')
    requests = json.loads(Path(args.requests).read_text())
    fixed = set(strings(requests))
    rows = []
    for case in requests:
        status, body = call(bases[case['service']], case['path'], case['request'], case['headers'])
        expected = 401 if 'missing_identity' in case['name'] else 403 if 'tenant_mismatch' in case['name'] else 200
        if status != expected:
            raise AssertionError(f'{case["name"]}: expected {expected}, got {status}: {body}')
        rows.append({'case': case['name'], 'status': status, 'response': body})
    report = {'captured_at_utc': datetime.now(timezone.utc).isoformat(),
              'mode': 'isolated-local-http-real-ws-b-ws-c-ws-d-synthetic-contexts-llm-unavailable',
              'network': 'internal Docker network, no external egress or host ports', 'requests': requests,
              'raw_responses': rows, 'normalized_responses': normalize(rows, fixed), 'comparison': None}
    if args.compare:
        previous = json.loads(Path(args.compare).read_text())['normalized_responses']
        if previous != report['normalized_responses']:
            diff = ''.join(difflib.unified_diff(json.dumps(previous,indent=2).splitlines(True),
                           json.dumps(report['normalized_responses'],indent=2).splitlines(True),fromfile='before',tofile='after'))
            output.with_suffix('.diff').write_text(diff)
            report['comparison'] = 'FAIL'
        else:
            report['comparison'] = 'PASS'
    output.write_text(json.dumps(report, indent=2, sort_keys=True) + '\n')
    print(json.dumps({'captured': len(rows), 'comparison': report['comparison'], 'file': str(output)}))
    if report['comparison'] == 'FAIL':
        raise SystemExit(1)

if __name__ == '__main__':
    main()
