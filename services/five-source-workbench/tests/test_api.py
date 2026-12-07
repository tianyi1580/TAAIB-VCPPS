from fastapi.testclient import TestClient

from taaib_workbench.app_factory import create_development_app


def test_status_endpoint_exposes_integration_binding_state():
    client = TestClient(create_development_app())
    response = client.get('/api/intelligence/status')
    assert response.status_code == 200
    body = response.json()
    assert body['director_bound'] is True
    assert body['enforcement_bound'] is True
    assert set(body['adapters_bound']) == {'A', 'T', 'D', 'R', 'E'}


def test_execute_endpoint_degrades_visibly_when_sources_unbound():
    client = TestClient(create_development_app())
    response = client.post('/api/intelligence/query/execute', json={
        'question': 'What is happening right now on the selected line?',
        'context': {'tenant_id': 'tenant-1', 'vcpps_id': 'vcpps-1'},
        'actor': {'roles': ['operator']}
    })
    assert response.status_code == 200
    body = response.json()
    assert body['correlation_id'].startswith('corr-')
    assert any(g['code'] in {'CAPABILITY_NOT_SPECIFIED', 'SOURCE_CALL_FAILED', 'SOURCE_NO_DATA'} for g in body['gaps']) or any(t['status'] == 'unavailable' for t in body['trace'])
    assert len(body['plan']['decisions']) == 5


def test_admin_policy_mutation_requires_admin_role_in_dev_stub():
    client = TestClient(create_development_app())
    body = {
        'profile': {
            'source': 'E', 'enabled': True, 'allowed_roles': ['finance'],
            'allowed_capabilities': [], 'freshness_requirement': 'unknown',
            'redact_fields': [], 'metadata': {}
        },
        'actor': {'roles': ['operator']}
    }
    response = client.put('/api/intelligence/admin/policy/E', json=body)
    assert response.status_code == 403

    body['actor']['roles'] = ['workbench-admin']
    response = client.put('/api/intelligence/admin/policy/E', json=body)
    assert response.status_code == 200
    assert response.json()['allowed_roles'] == ['finance']
