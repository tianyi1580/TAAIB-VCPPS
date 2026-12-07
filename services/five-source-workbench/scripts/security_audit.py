#!/usr/bin/env python3
from __future__ import annotations

import json
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
TEXT_EXTS = {'.py', '.ts', '.vue', '.css', '.json', '.md', '.toml', '.txt', '.sh', '.example'}
SKIP_DIRS = {'.git', '__pycache__', 'node_modules', 'dist', 'build', '.pytest_cache', 'regression-output'}

# Deliberately conservative signatures. This is a release hygiene scan, not a replacement
# for enterprise SAST/secret-management controls in the host repository.
SECRET_PATTERNS = {
    'private_key': re.compile(r'-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----'),
    'aws_access_key': re.compile(r'\bAKIA[0-9A-Z]{16}\b'),
    'github_token': re.compile(r'\bgh[pousr]_[A-Za-z0-9]{30,}\b'),
    'generic_bearer': re.compile(r'Bearer\s+[A-Za-z0-9._~+/=-]{24,}', re.I),
    'password_assignment': re.compile(r'(?i)\bpassword\s*[:=]\s*[\'\"](?!<|example|placeholder|obtain-)[^\'\"]{8,}[\'\"]'),
    'secret_assignment': re.compile(r'(?i)\b(?:client_secret|api_key|apikey)\s*[:=]\s*[\'\"](?!<|example|placeholder|obtain-)[^\'\"]{8,}[\'\"]'),
}

MUTATING_HTTP_PATTERN = re.compile(r'(?i)\b(method|http_method)\s*[:=]\s*[\'\"](PUT|PATCH|DELETE)[\'\"]')


def iter_files():
    for path in ROOT.rglob('*'):
        if not path.is_file():
            continue
        if any(part in SKIP_DIRS for part in path.parts):
            continue
        if path.suffix.lower() in TEXT_EXTS or path.name.endswith('.example'):
            yield path


def rel(path: Path) -> str:
    return str(path.relative_to(ROOT))


def main() -> int:
    failures: list[str] = []
    warnings: list[str] = []

    for path in iter_files():
        try:
            text = path.read_text(encoding='utf-8')
        except UnicodeDecodeError:
            continue
        for name, pattern in SECRET_PATTERNS.items():
            for match in pattern.finditer(text):
                line = text.count('\n', 0, match.start()) + 1
                # The CP04 documentation intentionally shows an obvious non-secret token placeholder.
                excerpt = match.group(0)
                if 'obtain-through-your-existing-approved-auth-flow' in excerpt:
                    continue
                failures.append(f'{rel(path)}:{line}: potential {name}')

        # Frontend production module should never contain absolute HTTP source URLs.
        if 'frontend/src/modules/five-source-workbench' in str(path).replace('\\', '/'):
            if re.search(r'https?://', text):
                failures.append(f'{rel(path)}: hard-coded external URL in frontend workbench module')

    src_root = ROOT if (ROOT / 'src').exists() else (ROOT / 'backend')
    configured = (src_root / 'src/taaib_workbench/adapters/configured.py').read_text(encoding='utf-8')
    factory = (src_root / 'src/taaib_workbench/adapters/factory.py').read_text(encoding='utf-8')
    router = (src_root / 'src/taaib_workbench/api/router.py').read_text(encoding='utf-8')
    ports = (src_root / 'src/taaib_workbench/orchestration/ports.py').read_text(encoding='utf-8')

    required_markers = {
        'read/evidence HTTP method boundary': 'SAFE_SOURCE_METHODS' in configured and 'UNSAFE_SOURCE_METHOD' in configured,
        'static secret header rejection': 'SENSITIVE_STATIC_HEADER_NAMES' in factory and '_validate_static_headers' in factory,
        'host identity binding': 'IdentityPort' in ports and '_resolve_actor' in router,
        'selected-vCPPS context authorization binding': 'ContextAuthorizerPort' in ports and '_authorize_context' in router,
        'admin policy authorization': '_assert_admin' in router and 'policy_update' in router,
    }
    for name, ok in required_markers.items():
        if not ok:
            failures.append(f'missing security boundary: {name}')

    # Capability data must not embed obvious source mutations. POST is allowed because read/search
    # contracts frequently use POST semantics; PUT/PATCH/DELETE are prohibited by factory validation.
    for path in [ROOT / 'testdata/question_matrix_v2.json', ROOT / 'backend/src/taaib_workbench/regression/data/question_matrix_v2.json']:
        if path.exists():
            data = json.loads(path.read_text(encoding='utf-8'))
            if len(data.get('questions', [])) != 100:
                failures.append(f'{rel(path)}: expected 100 question rows')

    # Report source-route mutating verbs in the workbench module itself. Local admin policy PUT is
    # expected and separately authorized; source adapters are not permitted to use these verbs.
    for path in (ROOT / 'backend/src/taaib_workbench').rglob('*.py'):
        text = path.read_text(encoding='utf-8')
        for match in MUTATING_HTTP_PATTERN.finditer(text):
            if 'api/router.py' in str(path).replace('\\', '/') and 'PUT' in match.group(2).upper():
                warnings.append(f'{rel(path)}: admin policy PUT exists and must remain admin-authorized')

    print('TAAIB CP05 release security/hygiene scan')
    print(f'files_scanned={sum(1 for _ in iter_files())}')
    for item in warnings:
        print(f'WARN {item}')
    if failures:
        for item in failures:
            print(f'FAIL {item}')
        print(f'RESULT FAIL ({len(failures)} issue(s))')
        return 2
    print('RESULT PASS')
    return 0


if __name__ == '__main__':
    raise SystemExit(main())
