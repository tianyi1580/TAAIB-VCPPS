import keycloak from '../../auth/keycloak';
import type { AdminDocumentApi } from './types';

export async function openStarterDocumentPreview(
  api: AdminDocumentApi,
  useCaseId: string,
  documentId: string,
  revisionId: string,
): Promise<void> {
  // Open synchronously in the click gesture so popup blockers do not swallow the tab.
  const previewWindow = window.open('about:blank', '_blank');
  const path = api.protectedPreviewUrl(useCaseId, documentId, revisionId);
  const url = path.startsWith('http') ? path : `${window.location.origin}${path}`;
  try {
    await keycloak.updateToken(30).catch(() => undefined);
    const response = await fetch(url, {
      headers: {
        Authorization: `Bearer ${keycloak.token || ''}`,
        Accept: 'application/pdf',
      },
      cache: 'no-store',
    });
    if (!response.ok) {
      const detail = await response.text().catch(() => '');
      throw new Error(`Preview HTTP ${response.status}${detail ? `: ${detail.slice(0, 180)}` : ''}`);
    }
    const blob = await response.blob();
    const blobUrl = URL.createObjectURL(blob);
    if (previewWindow && !previewWindow.closed) {
      previewWindow.location.replace(blobUrl);
    } else {
      window.open(blobUrl, '_blank', 'noopener,noreferrer');
    }
    window.setTimeout(() => URL.revokeObjectURL(blobUrl), 120_000);
  } catch (err) {
    if (previewWindow && !previewWindow.closed) previewWindow.close();
    throw err;
  }
}
