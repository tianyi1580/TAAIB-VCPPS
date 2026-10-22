#!/usr/bin/env python3
from __future__ import annotations

import hashlib
import json
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
MANIFEST = ROOT / 'FINAL_RELEASE_MANIFEST.json'


def main() -> int:
    if not MANIFEST.exists():
        print('FAIL FINAL_RELEASE_MANIFEST.json not found')
        return 2
    data = json.loads(MANIFEST.read_text(encoding='utf-8'))
    failures: list[str] = []
    for item in data.get('files', []):
        path = ROOT / item['path']
        if not path.exists():
            failures.append(f"missing: {item['path']}")
            continue
        raw = path.read_bytes()
        size = len(raw)
        digest = hashlib.sha256(raw).hexdigest()
        if size != item['size_bytes']:
            failures.append(f"size mismatch: {item['path']}")
        if digest != item['sha256']:
            failures.append(f"sha256 mismatch: {item['path']}")
    if failures:
        for failure in failures:
            print('FAIL', failure)
        print(f'RESULT FAIL ({len(failures)} manifest mismatch(es))')
        return 2
    print(f"RESULT PASS files={len(data.get('files', []))} version={data.get('version')}")
    return 0


if __name__ == '__main__':
    raise SystemExit(main())
