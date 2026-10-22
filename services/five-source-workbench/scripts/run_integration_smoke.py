#!/usr/bin/env python3
from __future__ import annotations

from fastapi.testclient import TestClient

from taaib_workbench.app_factory import create_development_app


def require(condition: bool, message: str) -> None:
    if not condition:
        raise RuntimeError(message)


def main() -> int:
    client = TestClient(create_development_app())

    status = client.get('/api/intelligence/status')
    require(status.status_code == 200, f'status endpoint failed: {status.status_code}')
    status_body = status.json()
    require(set(status_body['adapters_bound']) == {'A', 'T', 'D', 'R', 'E'}, 'not all five adapters are registered')
    require(status_body['director_bound'] is True, 'development Director port not bound')
    require(status_body['enforcement_bound'] is True, 'development Enforcement port not bound')

    health = client.get('/api/intelligence/sources/health', params={'tenant_id': 'smoke-tenant', 'vcpps_id': 'smoke-vcpps'})
    require(health.status_code == 200, f'health endpoint failed: {health.status_code}')
    require(len(health.json()) == 5, 'health endpoint did not return five source states')

    payload = {
        'question': 'What is happening right now on the selected line?',
        'context': {
            'tenant_id': 'smoke-tenant',
            'site_id': 'smoke-site',
            'plant_id': 'smoke-plant',
            'vcpps_id': 'smoke-vcpps',
            'aas_path': '/AAS/Smoke/Line1',
            'time_window': {'preset': 'last_30_minutes'},
        },
        'actor': {'user_id': 'smoke-user', 'roles': ['operator']},
        'requested_mode': 'developer',
    }

    plan = client.post('/api/intelligence/query/plan', json=payload)
    require(plan.status_code == 200, f'plan endpoint failed: {plan.status_code} {plan.text}')
    plan_body = plan.json()
    require(len(plan_body['plan']['decisions']) == 5, 'plan did not contain five source decisions')

    execute = client.post('/api/intelligence/query/execute', json=payload)
    require(execute.status_code == 200, f'execute endpoint failed: {execute.status_code} {execute.text}')
    execute_body = execute.json()
    correlation_id = execute_body['correlation_id']
    require(correlation_id.startswith('corr-'), 'execute did not return a correlation ID')
    require(len(execute_body['plan']['decisions']) == 5, 'execute result lost source decision states')

    replay = client.get(f'/api/intelligence/evidence/{correlation_id}')
    require(replay.status_code == 200, f'replay endpoint failed: {replay.status_code}')
    require(replay.json()['correlation_id'] == correlation_id, 'replay correlation mismatch')

    # Admin policy endpoints must not become public merely because the seed is mounted.
    policy = client.get('/api/intelligence/admin/policy')
    require(policy.status_code == 403, f'admin policy list unexpectedly public: {policy.status_code}')

    print('Workbench integration smoke PASS')
    print(f"release={status_body['release_version']} correlation_id={correlation_id}")
    return 0


if __name__ == '__main__':
    raise SystemExit(main())
