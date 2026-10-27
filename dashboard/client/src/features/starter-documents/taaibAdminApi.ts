import keycloak from '../../auth/keycloak';
import type {
  AdminDocument,
  AdminDocumentApi,
  AdminDocumentCollection,
  UploadRequest,
  UploadedRevision,
} from './types';
import { AdminHttpError, createProtectedAdminRestApi } from './protectedAdminRestApi';

const BASE_PATH = '/api/subscription/admin/starter-use-cases';

function stripHostEnvelope<T extends Record<string, unknown>>(data: T): T {
  const { status: _s, templateId: _t, ...rest } = data;
  return rest as T;
}

function normalizeDocument(raw: Record<string, unknown>): AdminDocument {
  const doc = stripHostEnvelope(raw);
  const revisions = Array.isArray(doc.revisions) ? doc.revisions : [];
  return {
    ...(doc as unknown as AdminDocument),
    revisions: revisions.map((r) => {
      const rev = r as Record<string, unknown>;
      const ready =
        rev.readyForActivation === true
        || (rev.status === 'staged' && rev.scanStatus === 'clean' && rev.previewStatus === 'ready');
      return { ...rev, readyForActivation: ready } as AdminDocument['revisions'][number];
    }),
  };
}

/** TAAIB host adapter: Bearer auth + `{ status: true }` JSON envelopes from subscription admin routes. */
export function createTaaibStarterDocumentAdminApi(): AdminDocumentApi {
  const inner = createProtectedAdminRestApi({
    basePath: BASE_PATH,
    writeHeaders: async () => {
      await keycloak.updateToken(30).catch(() => undefined);
      if (!keycloak.token) throw new AdminHttpError(401, 'HTTP_401');
      return { Authorization: `Bearer ${keycloak.token}` };
    },
    fetchImpl: async (path, init) => {
      await keycloak.updateToken(30).catch(() => undefined);
      const headers = new Headers(init?.headers as HeadersInit);
      headers.set('Accept', 'application/json');
      if (keycloak.token) headers.set('Authorization', `Bearer ${keycloak.token}`);
      const response = await fetch(path, { ...init, headers, cache: 'no-store' });
      if (!response.ok) throw new AdminHttpError(response.status, `HTTP_${response.status}`);
      const data = (await response.json()) as Record<string, unknown>;
      if (data.status !== true) throw new AdminHttpError(502, 'INVALID_RESPONSE');

      if (Array.isArray(data.documents)) {
        const collection: AdminDocumentCollection = {
          documents: data.documents.map((d) => normalizeDocument(d as Record<string, unknown>)),
          capabilities: (data.capabilities as AdminDocumentCollection['capabilities']) || {
            canManage: false,
            canPublish: false,
          },
        };
        return new Response(JSON.stringify(collection), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }

      const doc = normalizeDocument(data);
      return new Response(JSON.stringify(doc), { status: 200, headers: { 'Content-Type': 'application/json' } });
    },
  });

  return {
    ...inner,
    async create(useCaseId, meta) {
      const doc = await inner.create(useCaseId, meta);
      return { ...doc, revisions: doc.revisions || [] };
    },
    upload(request: UploadRequest): Promise<UploadedRevision> {
      return inner.upload(request);
    },
  };
}
