import keycloak from '../../auth/keycloak';
import type { AdminDocumentApi } from './types';

export async function openStarterDocumentPreview(
  api: AdminDocumentApi,
  useCaseId: string,
  documentId: string,
  revisionId: string,
): Promise<void> {
  const path = api.protectedPreviewUrl(useCaseId, documentId, revisionId);
  const url = path.startsWith('http') ? path : `${window.location.origin}${path}`;
  await keycloak.updateToken(30).catch(() => undefined);
  const response = await fetch(url, {
    headers: {
      Authorization: `Bearer ${keycloak.token || ''}`,
      Accept: 'application/pdf',
    },
    cache: 'no-store',
  });
  if (!response.ok) throw new Error('Preview is not available yet.');
  const blob = await response.blob();
  const blobUrl = URL.createObjectURL(blob);
  window.open(blobUrl, '_blank', 'noopener,noreferrer');
  window.setTimeout(() => URL.revokeObjectURL(blobUrl), 120_000);
}
