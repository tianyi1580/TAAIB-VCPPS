"""Check the real local ws-b mount with no identity and an unavailable ws-a.

Only run in docker-compose.review.yml: the host URL intentionally refuses all
connections. Positive membership/replay checks live in test_platform_mount.py.
"""
import argparse
from datetime import datetime, timezone
import json
from pathlib import Path

from capture_http import call


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--out', required=True)
    output = Path(parser.parse_args().out)
    if output.exists():
        raise SystemExit('Use a fresh evidence filename')
    base = 'http://ws-b:8001'
    status, body = call(base, '/rag/workbench/status')
    assert status == 200
    assert body['require_host_identity'] and body['require_context_authorizer']
    results = []
    payload = {'question': 'Synthetic review',
               'context': {'tenant_id': 'tenant-a', 'vcpps_id': 'line-01'},
               'actor': {'user_id': 'forged-admin', 'roles': ['admin']}}
    for name, headers, expected, code in (
        ('empty-identity', {}, 401, 'IDENTITY_UNAUTHORIZED'),
        ('host-unavailable', {'X-Forwarded-Email': 'review@example.invalid'}, 503, 'CONTEXT_CHECK_UNAVAILABLE'),
    ):
        for route in ('query/plan', 'query/execute', 'sources/R/test', 'sources/health'):
            path = '/rag/workbench/' + route
            request = payload
            if route == 'sources/health':
                path += '?tenant_id=tenant-a&vcpps_id=line-01'
                request = None
            status, response = call(base, path, request, headers)
            assert status == expected and response['detail']['code'] == code, (route, response)
            results.append({'case': name, 'path': path, 'status': status, 'response': response})
    output.write_text(json.dumps({'captured_at_utc': datetime.now(timezone.utc).isoformat(),
        'mode': 'isolated-local-real-http-host-deliberately-unavailable',
        'status': 'PASS', 'workbench_status': body, 'cases': results}, indent=2) + '\n')
    print(json.dumps({'status': 'PASS', 'cases': len(results)}))


if __name__ == '__main__':
    main()
