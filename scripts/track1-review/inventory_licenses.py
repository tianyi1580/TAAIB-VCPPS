#!/usr/bin/env python3
"""Inventory declared components; unknown licenses remain explicit release-review items."""
import csv
import importlib.metadata as metadata
import json
from pathlib import Path
import re

ROOT = Path(__file__).resolve().parents[2]

def inventory():
    rows=[]
    for path in [ROOT/'backend/requirements.txt', *sorted((ROOT/'services').glob('*/requirements.txt'))]:
        for line in path.read_text().splitlines():
            declaration=line.split('#',1)[0].strip()
            match=re.match(r'([A-Za-z0-9_.-]+)',declaration)
            if not match: continue
            name=match.group(1)
            version,license_value='not installed','UNKNOWN'
            try:
                dist=metadata.distribution(name)
                version=dist.version
                license_value=dist.metadata.get('License-Expression') or '; '.join(
                    item for item in dist.metadata.get_all('Classifier',[]) if item.startswith('License ::')) or 'UNKNOWN'
            except metadata.PackageNotFoundError:
                pass
            rows.append(['python',str(path.relative_to(ROOT)),name,declaration,version,license_value,
                         'review metadata' if license_value!='UNKNOWN' else 'release review required'])
    package=json.loads((ROOT/'frontend/package.json').read_text())
    lock=json.loads((ROOT/'frontend/package-lock.json').read_text()).get('packages',{})
    for section in ['dependencies','devDependencies']:
        for name,decl in package.get(section,{}).items():
            row=lock.get('node_modules/'+name,{})
            local=ROOT/'frontend/node_modules'/name/'package.json'
            installed=json.loads(local.read_text()) if local.exists() else {}
            license_value=row.get('license') or installed.get('license') or 'UNKNOWN'
            rows.append(['npm',section,name,decl,row.get('version','unknown'),str(license_value),'review metadata'])
    rows.append(['model','services/embeddings/Dockerfile','BAAI/bge-small-en-v1.5',
        '5c38ec7c405ec4b44b94cc5a9bb96e735b38267a','pinned revision','UNKNOWN','review model license and notices before release'])
    return rows

if __name__=='__main__':
    path=Path(__file__).with_name('license-inventory.csv')
    with path.open('w',newline='') as stream:
        writer=csv.writer(stream)
        writer.writerow(['kind','scope','component','declaration','local_version','license_metadata','review_status'])
        writer.writerows(inventory())
    print('Wrote declared component inventory; dependency/image transitive notices remain release review.')
