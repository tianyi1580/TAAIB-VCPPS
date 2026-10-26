export interface PublicStarterSummary {
  templateId: string
  title: string
  description: string
  publishedAt: string | null
  documentCount: number
}

export interface PublicStarterDocument {
  id: string
  useCaseId: string
  title: string
  description: string
  category: string
  sortOrder: number
  mime: string
  previewUrl: string
}

export interface PublicStarterDetail extends PublicStarterSummary {
  documents: PublicStarterDocument[]
}

export interface PublicEmbedPolicy {
  allowedOrigins: string[]
  frameAncestors: string
  marketingPath: string
}

const API_PREFIX = '/api/public'

async function publicFetch<T>(path: string): Promise<T> {
  const res = await fetch(`${API_PREFIX}${path}`, {
    headers: { Accept: 'application/json' },
    credentials: 'omit',
    cache: 'no-store',
  })
  const body = await res.json().catch(() => ({}))
  if (!res.ok) {
    const code = (body as { code?: string }).code || `HTTP_${res.status}`
    const message = (body as { message?: string }).message || 'Request failed'
    const err = new Error(message) as Error & { code?: string; status?: number }
    err.code = code
    err.status = res.status
    throw err
  }
  return body as T
}

export async function fetchPublicStarterCatalog(): Promise<PublicStarterSummary[]> {
  const data = await publicFetch<{ items?: PublicStarterSummary[] }>('/starter-use-cases')
  return Array.isArray(data.items) ? data.items : []
}

export async function fetchPublicStarterDetail(templateId: string): Promise<PublicStarterDetail> {
  return publicFetch<PublicStarterDetail>(`/starter-use-cases/${encodeURIComponent(templateId)}`)
}

export async function fetchPublicEmbedPolicy(): Promise<PublicEmbedPolicy> {
  const data = await publicFetch<PublicEmbedPolicy & { status?: boolean }>('/starter-use-cases/embed-policy')
  return {
    allowedOrigins: data.allowedOrigins || [],
    frameAncestors: data.frameAncestors || '',
    marketingPath: data.marketingPath || 'https://tiemaccorporation.com/industry-starters',
  }
}

export function publicPreviewUrl(templateId: string, documentId: string): string {
  return `${API_PREFIX}/starter-use-cases/${encodeURIComponent(templateId)}/documents/${encodeURIComponent(documentId)}/preview`
}
