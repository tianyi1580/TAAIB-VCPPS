"""Produce Sprint 1 evidence using real local MongoDB, Qdrant, embeddings and OpenDataLoader.

Run inside the existing rag-ingest image with source mounted at /app. Uses only synthetic
fixtures and new, uniquely named review stores; it never overwrites an existing database.
"""
from __future__ import annotations
import argparse
import csv
from dataclasses import asdict, replace
from datetime import datetime, timezone
import hashlib
import json
import math
import os
from pathlib import Path
import sys
import uuid

sys.dont_write_bytecode = True
APP = Path(os.getenv('RAG_INGEST_SOURCE', '/app'))
sys.path.insert(0, str(APP))
from config import Settings
from embed_client import EmbeddingsClient
from indexer import PAYLOAD_FIELDS, QdrantIndexer
from parser_odl import OdlParser
from pipeline import sync
from registry import MongoStore
from source_fixture import load_fixture
from tests.pdfgen import text_pdf


def write_json(path, data):
    path.write_text(json.dumps(data, indent=2, sort_keys=True, default=lambda x: x.isoformat()) + '\n')


def require(condition, message):
    if not condition:
        raise AssertionError(message)


def run(args):
    output = Path(args.out)
    output.mkdir(parents=True, exist_ok=True)
    require(not (output / 'ingestion.json').exists(), 'Use a fresh output directory for each review run')
    settings = Settings.from_env()
    # Prevent accidental use of client endpoints/configuration; only the named local stack.
    require(settings.mongo_uri == 'mongodb://mongo:27017', 'Expected the local review MongoDB')
    require(settings.qdrant_url == 'http://qdrant:6333', 'Expected the local review Qdrant')
    # The local compose model has a service alias; CI starts it inside the job.
    require(settings.embeddings_url in {'http://embeddings:8080', 'http://127.0.0.1:8080'},
            'Expected the local review embeddings')
    suffix = datetime.now(timezone.utc).strftime('%Y%m%dT%H%M%SZ') + '_' + uuid.uuid4().hex[:8]
    database = 'sprint1_review_' + suffix
    collection = database + '__bge_small_en_v1_5__384'
    store = MongoStore(settings.mongo_uri, database)
    require(database not in store._client.list_database_names(), 'Review database already exists')
    store.ping()
    store.ensure_indexes()
    indexer = QdrantIndexer(settings.qdrant_url, collection, settings.embedding_dim)
    require(indexer._request('GET', indexer._path(), allow_404=True) is None, 'Review collection already exists')
    indexer.ensure_collection()
    embedder = EmbeddingsClient(settings.embeddings_url, settings.embedding_dim)
    model = embedder.health()
    require(model['dim'] == 384 and model['revision'] != 'unknown', 'Pinned 384-dim embeddings required')
    parser = OdlParser(settings.max_pages)
    report = {'date_utc': datetime.now(timezone.utc).isoformat(), 'status': 'RUNNING',
              'mode': 'real-local-services-synthetic-fixtures', 'database': database, 'collection': collection,
              'embeddings': model, 'parser': parser.describe(), 'source_commit': args.source_commit,
              'source_working_tree': True, 'cases': [], 'initial_documents': [], 'snapshots': {}}
    write_json(output / 'ingestion.json', report)

    def qdrant_points():
        points, offset = [], None
        while True:
            body = {'limit': 256, 'with_payload': True, 'with_vector': True}
            if offset is not None:
                body['offset'] = offset
            page = indexer._request('POST', indexer._path('/points/scroll'), body)['result']
            points.extend(page['points'])
            offset = page.get('next_page_offset')
            if offset is None:
                return points

    def rows(tenant, vcpps):
        result = []
        for document in store.documents_for_vcpps(vcpps, tenant):
            cards = store.cards_for_doc(document['_id'])
            point_count = indexer.count_doc(document['_id'])
            result.append({'tenant_id': tenant, 'vcpps_id': vcpps, 'filename': document['filename'],
                           'doc_id': document['_id'], 'status': document['status'],
                           'approval_status': document['approval_status'], 'pages': document.get('page_count'),
                           'mongo_cards': len(cards), 'qdrant_points': point_count,
                           'failure_code': (document.get('failure') or {}).get('code'),
                           'max_chunk_tokens': max((c['token_count'] for c in cards), default=0)})
            if document['status'] == 'indexed':
                require(len(cards) == document['chunk_count'] == point_count > 0, 'Mongo/Qdrant count mismatch')
                for card in cards:
                    require((card['tenant_id'], card['vcpps_id'], card['aas_shell_id']) ==
                            (tenant, vcpps, document['aas_shell_id']), 'Chunk scope/lineage mismatch')
                    require(card['status'] == 'active' and card['approval_status'] == 'approved', 'Card not retrievable')
                    require(card['doc_version'] and card['embedding_model'], 'Missing citation/model version')
                    require(card['text'] and card['locations'] and card['token_count'] <= 480, 'Invalid chunk')
                    pages = sorted({loc['page'] for loc in card['locations']})
                    require(len(pages) <= 2 and max(pages) - min(pages) <= 1, 'Chunk spans too many/nonconsecutive pages')
                    require(all(1 <= loc['page'] <= document['page_count'] and len(loc['bbox']) == 4
                                for loc in card['locations']), 'Invalid page/bbox')
                require(embedder.count([c['text'] for c in cards]) == [c['token_count'] for c in cards],
                        'Stored token counts differ from actual model tokenizer')
            if document['status'] == 'failed':
                require(not cards and point_count == 0 and result[-1]['failure_code'] == 'PARSE_EMPTY', 'Scan leaked into index')
            if document['status'] in {'superseded', 'retired'}:
                require(point_count == 0 and all(c['status'] == document['status'] for c in cards), 'Closed version still active')
        return result

    def snapshot(name):
        docs = list(store._documents.find({}).sort('_id', 1))
        cards = list(store._cards.find({}).sort('_id', 1))
        points = qdrant_points()
        for point in points:
            card = next((c for c in cards if c['_id'] == point['id']), None)
            require(card and card['status'] == 'active', 'Orphan/closed Qdrant point')
            require(set(point['payload']) == set(PAYLOAD_FIELDS) and 'text' not in point['payload'], 'Index is not payload-only')
            for field in ('tenant_id', 'vcpps_id', 'aas_shell_id', 'doc_id', 'approval_status'):
                require(point['payload'][field] == card[field], f'Qdrant/Mongo mismatch: {field}')
            vector = point['vector']
            require(len(vector) == 384 and all(math.isfinite(v) for v in vector), 'Invalid vector')
            norm = math.sqrt(sum(v*v for v in vector))
            require(abs(norm - 1) < 0.001, 'Embedding vector is not normalized')
        public_points = [{'id': p['id'], 'payload': p['payload'], 'vector_dim': len(p['vector']),
                          'vector_l2_norm': math.sqrt(sum(v*v for v in p['vector']))} for p in points]
        write_json(output / f'{name}-mongo-documents.json', docs)
        write_json(output / f'{name}-mongo-cards.json', cards)
        write_json(output / f'{name}-qdrant-points.json', public_points)
        report['snapshots'][name] = {'documents': len(docs), 'cards': len(cards), 'active_points': len(points)}
        return docs, cards, public_points

    options = dict(store=store, parser=parser, counter=embedder, embedder=embedder, indexer=indexer,
                   max_file_bytes=settings.max_file_mb * 1024 * 1024, started_by='sprint1-review@example.invalid',
                   approve_by='sprint1-review@example.invalid')
    scopes = []
    try:
        for relative in ('tenant-a/line-01', 'tenant-a/line-02', 'tenant-b/line-03'):
            folder = Path(args.fixtures) / relative
            manifest = json.loads((folder / 'manifest.json').read_text())
            tenant, vcpps = manifest['tenant_id'], manifest['vcpps_id']
            sources = load_fixture(folder, tenant, vcpps)
            scopes.append((tenant, vcpps, sources))
            first = sync(sources, tenant_id=tenant, vcpps_id=vcpps, **options)
            expected_failed = sum(not x['fixture_expectations']['text_layer'] for x in manifest['documents'])
            require(first.counts['indexed'] == 4 and first.counts['failed'] == expected_failed, 'Unexpected initial counts')
            require(first.exit_code == (1 if expected_failed else 0), 'Unexpected initial exit code')
            report['cases'].append({'case': 'initial-sync', 'scope': relative, 'result': asdict(first), 'pass': True})
            report['initial_documents'].extend(rows(tenant, vcpps))
            print(f'PASS initial {relative}: indexed=4 failed={expected_failed}', flush=True)
        before = snapshot('initial')
        questions = json.loads((Path(args.fixtures) / 'questions.json').read_text())['answerable']
        for question in questions:
            for expected in question['expected']:
                candidates = [c for c in before[1] if c['tenant_id'] == question['context']['tenant_id'] and
                              c['vcpps_id'] == question['context']['vcpps_id'] and c['filename'] == expected['filename']]
                require(any(expected['page'] in [loc['page'] for loc in c['locations']] and
                            ' '.join(expected['answer_quote'].split()) in ' '.join(c['text'].split()) for c in candidates),
                        f'Ground-truth page lost during ingestion: {question["id"]}')
        report['cases'].append({'case': 'ground-truth-page-preservation', 'questions': len(questions), 'pass': True,
                                'note': 'Chunk preservation check, not retrieval recall or answer acceptance'})
        for tenant, vcpps, sources in scopes:
            again = sync(sources, tenant_id=tenant, vcpps_id=vcpps, **options)
            require(again.counts['skipped_unchanged'] == len(sources) and again.counts['indexed'] == 0, 'Not idempotent')
            report['cases'].append({'case': 'unchanged-sync', 'scope': f'{tenant}/{vcpps}', 'result': asdict(again), 'pass': True})
        require(snapshot('unchanged') == before, 'Documents/cards/points changed during unchanged rerun')
        print('PASS all three unchanged reruns: identical documents/cards/points', flush=True)
        tenant, vcpps, sources = scopes[0]
        original = next(s for s in sources if s.filename == 'operating-manual.pdf')
        old = next(d for d in before[0] if d['tenant_id'] == tenant and d['vcpps_id'] == vcpps and d['filename'] == original.filename)
        revision = text_pdf([[(18, 'SYNTHETIC REVIEW REVISION - NOT A PRODUCTION PROCEDURE'),
                              (12, 'This local lifecycle fixture replaces the operating manual in the same synthetic AAS slot. '
                                   'Revision 2 requires checking the fictional REVIEW-REVISION-2 indicator before the simulated startup. '
                                   'The changed content must supersede the old hash and remove every old vector point. '
                                   'These instructions exist only to validate document lifecycle handling.')]])
        updated = [replace(s, data=revision, basyx_meta={**s.basyx_meta, 'doc_version': 'review-2.0'}) if s is original else s for s in sources]
        replacement = sync(updated, tenant_id=tenant, vcpps_id=vcpps, **options)
        require(replacement.counts['superseded'] == 1 and replacement.counts['indexed'] == 1, 'Replacement did not supersede/index')
        require(store.get_document(old['_id'])['status'] == 'superseded' and indexer.count_doc(old['_id']) == 0, 'Old version still indexed')
        require(store.cards_for_doc(old['_id']) and all(c['status'] == 'superseded' for c in store.cards_for_doc(old['_id'])), 'Old text not preserved')
        report['cases'].append({'case': 'changed-file-supersedes-old-version', 'old_doc_id': old['_id'], 'result': asdict(replacement), 'pass': True})
        report['final_documents'] = [row for t, v, _ in scopes for row in rows(t, v)]
        snapshot('superseded')
        write_json(output / 'jobs.json', list(store._jobs.find({}).sort('started_at', 1)))
        report['status'] = 'PASS'
        print('PASS changed version: old points removed, old text retained, replacement indexed', flush=True)
    except Exception as error:
        report['status'] = 'FAIL'
        report['error'] = f'{type(error).__name__}: {error}'
        raise
    finally:
        report['source_sha256'] = {str(p.relative_to(APP)): hashlib.sha256(p.read_bytes()).hexdigest()
                                   for p in APP.glob('*.py')}
        report['runner_sha256'] = hashlib.sha256(Path(__file__).read_bytes()).hexdigest()
        report['fixture_sha256'] = {str(p.relative_to(Path(args.fixtures))): hashlib.sha256(p.read_bytes()).hexdigest()
                                    for p in Path(args.fixtures).rglob('*') if p.is_file() and p.suffix in {'.json', '.pdf'}}
        write_json(output / 'ingestion.json', report)
        if report['initial_documents']:
            with (output / 'initial-documents.csv').open('w') as f:
                writer = csv.DictWriter(f, fieldnames=report['initial_documents'][0].keys())
                writer.writeheader(); writer.writerows(report['initial_documents'])
        store._client.close()
    return report

def argument_parser():
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument('--fixtures', default=str(APP / 'fixtures/synthetic'))
    ap.add_argument('--out', required=True)
    ap.add_argument('--source-commit', required=True)
    return ap


if __name__ == '__main__':
    report = run(argument_parser().parse_args())
    print(json.dumps({'status': report['status'], 'database': report['database'], 'collection': report['collection'],
                      'snapshots': report['snapshots']}, indent=2), flush=True)
