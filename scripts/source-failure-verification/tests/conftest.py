"""Reuse the actual Agentic and scoped-repository fixtures, not a new execution loop."""
import importlib.util
from pathlib import Path
import sys

ROOT = Path(__file__).resolve().parents[3]
sys.path[:0] = [str(ROOT), str(ROOT/'backend'), str(ROOT/'services/five-source-workbench/src')]
sys.dont_write_bytecode = True
from backend.tests.test_workbench_agentic_flow import flow, erp_flow

spec = importlib.util.spec_from_file_location('failure_repository_fixture',
       ROOT/'scripts/scoped-evidence-isolation/tests/conftest.py')
module = importlib.util.module_from_spec(spec)
spec.loader.exec_module(module)
system = module.system


import pytest
import httpx
import requests
import urllib.request


@pytest.fixture(autouse=True)
def external_network_is_forbidden(monkeypatch):
    def forbidden(*args, **kwargs):
        raise AssertionError('External network is forbidden in failure verification')
    async def async_forbidden(*args, **kwargs):
        forbidden()
    monkeypatch.setattr(requests.Session, 'request', forbidden)
    monkeypatch.setattr(urllib.request, 'urlopen', forbidden)
    monkeypatch.setattr(httpx.HTTPTransport, 'handle_request', forbidden)
    monkeypatch.setattr(httpx.AsyncHTTPTransport, 'handle_async_request', async_forbidden)
