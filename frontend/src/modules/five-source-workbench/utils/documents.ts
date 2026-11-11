import type { RagDocumentSummary } from '../types'

// Same rule as the documents route: anything else is not a document ID and gets no link.
const DOC_ID = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,199}$/

/** The documents routes sit next to the Workbench routes on the same public RAG boundary. */
export function documentsBaseUrl(workbenchBaseUrl: string): string {
  return `${workbenchBaseUrl.replace(/\/$/, '').replace(/\/workbench$/, '')}/documents`
}

/** Link to the stored PDF, opened at the cited page. Null when the reference is not a document ID. */
export function documentFileUrl(baseUrl: string, docId: string, vcppsId: string, page?: number | null): string | null {
  if (!DOC_ID.test(docId) || !vcppsId.trim()) return null
  const query = new URLSearchParams({ vcpps_id: vcppsId.trim() })
  const anchor = typeof page === 'number' && Number.isInteger(page) && page > 0 ? `#page=${page}` : ''
  return `${baseUrl}/${encodeURIComponent(docId)}/file?${query.toString()}${anchor}`
}

/** The file route serves approved, indexed PDFs only; other records show their status without a link. */
export function isViewable(document: RagDocumentSummary): boolean {
  return document.status === 'indexed' && document.approval_status === 'approved' && document.mime_type === 'application/pdf'
}
