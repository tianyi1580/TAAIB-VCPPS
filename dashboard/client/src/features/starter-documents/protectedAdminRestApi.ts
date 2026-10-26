import type {
  AdminDocument,
  AdminDocumentApi,
  AdminDocumentCollection,
  MetadataInput,
  MetadataUpdate,
  Publication,
  UploadRequest,
  UploadedRevision,
} from './types';

export class AdminHttpError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(status: number, code: string) {
    super(`Admin document HTTP request failed (${status})`);
    this.name = 'AdminHttpError';
    this.status = status;
    this.code = code;
  }
}

export type AdminWriteHeaders = () => Promise<Record<string, string>> | Record<string, string>;

export interface AdminRestConfig {
  basePath: string;
  writeHeaders: AdminWriteHeaders;
  fetchImpl?: typeof fetch;
  xhrFactory?: () => XMLHttpRequest;
}

function assertBasePath(input: string): string {
  if (typeof input !== 'string' || !/^\/[A-Za-z0-9/_-]+$/.test(input) || input.includes('//') || input.length > 250) {
    throw new TypeError('Admin route prefix must be a same-origin absolute URL path');
  }
  return input.replace(/\/$/, '');
}

function encodeId(id: string): string {
  if (!/^[A-Za-z0-9][A-Za-z0-9_.-]{0,127}$/.test(id)) throw new TypeError('Invalid resource ID');
  return encodeURIComponent(id);
}

function assertSafeAdminPayload(payload: unknown, allowUploadReceipt = false): asserts payload is Record<string, unknown> {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) throw new AdminHttpError(502, 'INVALID_RESPONSE');
  const raw = JSON.stringify(payload);
  if (
    /"(?:originalStorageKey|previewStorageKey|ownerTenantId|createdBySubject)"\s*:/.test(raw)
    || (!allowUploadReceipt && /"sha256"\s*:/.test(raw))
  ) {
    throw new AdminHttpError(502, 'UNSAFE_ADMIN_RESPONSE');
  }
}

export function createProtectedAdminRestApi(config: AdminRestConfig): AdminDocumentApi {
  const base = assertBasePath(config.basePath);
  const callFetch = config.fetchImpl ?? globalThis.fetch;
  if (typeof callFetch !== 'function') throw new TypeError('fetch implementation required');
  if (typeof config.writeHeaders !== 'function') throw new TypeError('Existing host write security headers are required');
  const root = (caseId: string) => `${base}/${encodeId(caseId)}/documents`;
  const doc = (caseId: string, docId: string) => `${root(caseId)}/${encodeId(docId)}`;

  async function request<T>(method: string, path: string, body?: unknown, signal?: AbortSignal): Promise<T> {
    const write = method !== 'GET';
    const headers: Record<string, string> = { Accept: 'application/json' };
    if (write) {
      Object.assign(headers, await config.writeHeaders());
      headers['Content-Type'] = 'application/json';
    }
    const init: RequestInit = { method, headers, credentials: 'same-origin', redirect: 'error', cache: 'no-store' };
    if (body !== undefined) init.body = JSON.stringify(body);
    if (signal) init.signal = signal;
    const response = await callFetch(path, init);
    if (!response.ok) throw new AdminHttpError(response.status, `HTTP_${response.status}`);
    const data: unknown = await response.json();
    assertSafeAdminPayload(data);
    return data as T;
  }

  function upload(input: UploadRequest): Promise<UploadedRevision> {
    return new Promise((resolve, reject) => {
      if (input.signal.aborted) {
        reject(new DOMException('Upload cancelled', 'AbortError'));
        return;
      }
      const xhr = config.xhrFactory ? config.xhrFactory() : new XMLHttpRequest();
      let settled = false;
      const settle = (error?: unknown, value?: UploadedRevision) => {
        if (settled) return;
        settled = true;
        input.signal.removeEventListener('abort', onAbort);
        if (error !== undefined) reject(error);
        else resolve(value!);
      };
      const onAbort = () => {
        xhr.abort();
        settle(new DOMException('Upload cancelled', 'AbortError'));
      };
      input.signal.addEventListener('abort', onAbort, { once: true });
      xhr.upload.onprogress = (event) => {
        if (!event.lengthComputable) return;
        input.onProgress({
          loaded: event.loaded,
          total: event.total,
          percent: Math.min(100, Math.round((event.loaded / Math.max(1, event.total)) * 100)),
        });
      };
      xhr.onload = () => {
        if (xhr.status < 200 || xhr.status >= 300) {
          settle(new AdminHttpError(xhr.status || 0, `HTTP_${xhr.status}`));
          return;
        }
        try {
          const obj: unknown = JSON.parse(xhr.responseText);
          assertSafeAdminPayload(obj, true);
          const envelope = obj as Record<string, unknown>;
          const data = (envelope.status === true ? envelope : obj) as Partial<UploadedRevision>;
          if (
            typeof data.revisionId !== 'string'
            || typeof data.attachmentId !== 'string'
            || data.processingState !== 'pending'
            || !Number.isSafeInteger(data.sizeBytes)
            || !/^([0-9a-f]{64})$/.test(String(data.sha256 ?? ''))
          ) {
            throw new AdminHttpError(502, 'INVALID_UPLOAD_RESPONSE');
          }
          settle(undefined, data as UploadedRevision);
        } catch (e) {
          settle(e);
        }
      };
      xhr.onerror = () => settle(new AdminHttpError(0, 'NETWORK_ERROR'));
      xhr.ontimeout = () => settle(new AdminHttpError(0, 'TIMEOUT'));
      xhr.onabort = () => settle(new DOMException('Upload cancelled', 'AbortError'));
      (async () => {
        try {
          const hostHeaders = await config.writeHeaders();
          if (settled) return;
          xhr.open('POST', `${doc(input.useCaseId, input.documentId)}/revisions`, true);
          xhr.withCredentials = false;
          xhr.setRequestHeader('Accept', 'application/json');
          xhr.setRequestHeader('Content-Type', input.declaration.mime);
          xhr.setRequestHeader('X-TAAIB-Original-Filename', encodeURIComponent(input.declaration.filename));
          xhr.setRequestHeader('X-TAAIB-Declared-Bytes', String(input.declaration.sizeBytes));
          xhr.setRequestHeader('X-TAAIB-Declared-Mime', input.declaration.mime);
          for (const [name, value] of Object.entries(hostHeaders)) {
            if (/^(content-length|host|cookie|origin)$/i.test(name)) {
              throw new TypeError('Reserved browser header cannot be overridden');
            }
            xhr.setRequestHeader(name, value);
          }
          if (input.signal.aborted) {
            onAbort();
            return;
          }
          xhr.send(input.file);
        } catch (e) {
          settle(e);
        }
      })().catch((e) => settle(e));
    });
  }

  return {
    list: (caseId, signal) => request<AdminDocumentCollection>('GET', root(caseId), undefined, signal),
    create: (caseId, meta: MetadataInput) => request<AdminDocument>('POST', root(caseId), meta),
    update: (caseId, id, body: MetadataUpdate) => request<AdminDocument>('PATCH', doc(caseId, id), body),
    publish: (caseId, id, target: Publication, expectedUpdatedAt: string) =>
      request<AdminDocument>('PATCH', `${doc(caseId, id)}/publication`, { target, expectedUpdatedAt }),
    activate: (caseId, id, revisionId: string, _expectedActiveRevisionId: string | null, expectedUpdatedAt?: string) =>
      request<AdminDocument>('POST', `${doc(caseId, id)}/revisions/${encodeId(revisionId)}/activate`, {
        expectedUpdatedAt,
      }),
    upload,
    protectedPreviewUrl: (caseId, id, revisionId) => `${doc(caseId, id)}/revisions/${encodeId(revisionId)}/preview`,
  };
}
