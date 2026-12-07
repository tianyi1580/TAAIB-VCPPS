import type {
  ActorContext,
  ContextSpine,
  DocumentApprovalResult,
  RagDocumentSummary,
  SourceAvailability,
  SourceCode,
  SourcePolicyProfile,
  SourceTestResponse,
  WorkbenchMode,
  WorkbenchPlanResult,
  WorkbenchResult,
  WorkbenchStatus
} from '../types'
import { documentFileUrl, documentsBaseUrl } from '../utils/documents'

export interface WorkbenchApiOptions {
  baseUrl?: string
  fetchImpl?: typeof fetch
  headers?: Record<string, string> | (() => Record<string, string>)
  credentials?: RequestCredentials
}

export interface WorkbenchApiLike {
  status(): Promise<WorkbenchStatus>
  health(context: ContextSpine): Promise<SourceAvailability[]>
  plan(question: string, context: ContextSpine, actor?: ActorContext, requestedMode?: WorkbenchMode): Promise<WorkbenchPlanResult>
  execute(question: string, context: ContextSpine, actor?: ActorContext, requestedMode?: WorkbenchMode): Promise<WorkbenchResult>
  replay(correlationId: string): Promise<WorkbenchResult>
  testSource(source: SourceCode, context: ContextSpine, capability?: string, actor?: ActorContext, parameters?: Record<string, unknown>): Promise<SourceTestResponse>
  listPolicies(): Promise<SourcePolicyProfile[]>
  updatePolicy(profile: SourcePolicyProfile, actor: ActorContext): Promise<SourcePolicyProfile>
  listDocuments(context: ContextSpine): Promise<RagDocumentSummary[]>
  documentFileUrl(docId: string, vcppsId: string, page?: number | null): string | null
  setDocumentApproval(docId: string, vcppsId: string, approved: boolean): Promise<DocumentApprovalResult>
}

export class WorkbenchApi implements WorkbenchApiLike {
  private readonly baseUrl: string
  private readonly documentsUrl: string
  private readonly fetchImpl: typeof fetch
  private readonly customHeaders?: WorkbenchApiOptions['headers']
  private readonly credentials?: RequestCredentials

  constructor(options: WorkbenchApiOptions = {}) {
    this.baseUrl = (options.baseUrl ?? '/api/intelligence').replace(/\/$/, '')
    this.documentsUrl = documentsBaseUrl(this.baseUrl)
    // Bound: calling the global fetch as a method of this object throws "Illegal invocation" in browsers.
    this.fetchImpl = options.fetchImpl ?? globalThis.fetch.bind(globalThis)
    this.customHeaders = options.headers
    this.credentials = options.credentials
  }

  async status(): Promise<WorkbenchStatus> {
    return this.request('/status')
  }

  async health(context: ContextSpine): Promise<SourceAvailability[]> {
    const params: Record<string, string> = {
      tenant_id: context.tenant_id,
      vcpps_id: context.vcpps_id
    }
    if (context.run_id) params.run_id = context.run_id
    if (context.site_id) params.site_id = context.site_id
    if (context.plant_id) params.plant_id = context.plant_id
    if (context.aas_shell_id) params.aas_shell_id = context.aas_shell_id
    if (context.aas_path) params.aas_path = context.aas_path
    const q = new URLSearchParams(params)
    return this.request(`/sources/health?${q.toString()}`)
  }

  async plan(
    question: string,
    context: ContextSpine,
    actor: ActorContext = { roles: [] },
    requestedMode: WorkbenchMode = 'operator'
  ): Promise<WorkbenchPlanResult> {
    return this.request('/query/plan', {
      method: 'POST',
      body: JSON.stringify({ question, context, actor, requested_mode: requestedMode })
    })
  }

  async execute(
    question: string,
    context: ContextSpine,
    actor: ActorContext = { roles: [] },
    requestedMode: WorkbenchMode = 'operator'
  ): Promise<WorkbenchResult> {
    return this.request('/query/execute', {
      method: 'POST',
      body: JSON.stringify({ question, context, actor, requested_mode: requestedMode })
    })
  }

  async replay(correlationId: string): Promise<WorkbenchResult> {
    return this.request(`/evidence/${encodeURIComponent(correlationId)}`)
  }

  async testSource(
    source: SourceCode,
    context: ContextSpine,
    capability?: string,
    actor: ActorContext = { roles: [] },
    parameters: Record<string, unknown> = {}
  ): Promise<SourceTestResponse> {
    return this.request(`/sources/${source}/test`, {
      method: 'POST',
      body: JSON.stringify({ context, capability, parameters, actor })
    })
  }

  async listPolicies(): Promise<SourcePolicyProfile[]> {
    return this.request('/admin/policy')
  }

  async updatePolicy(profile: SourcePolicyProfile, actor: ActorContext): Promise<SourcePolicyProfile> {
    return this.request(`/admin/policy/${profile.source}`, {
      method: 'PUT',
      body: JSON.stringify({ profile, actor })
    })
  }

  /** Tenant comes from the platform session on the server; only the selected vCPPS is sent. */
  async listDocuments(context: ContextSpine): Promise<RagDocumentSummary[]> {
    const q = new URLSearchParams({ vcpps_id: context.vcpps_id })
    const body = await this.request<{ documents?: RagDocumentSummary[] }>(`?${q.toString()}`, {}, this.documentsUrl)
    return Array.isArray(body?.documents) ? body.documents : []
  }

  documentFileUrl(docId: string, vcppsId: string, page?: number | null): string | null {
    return documentFileUrl(this.documentsUrl, docId, vcppsId, page)
  }

  /** The server writes the approval to the platform as the signed-in user; only the decision is sent. */
  async setDocumentApproval(docId: string, vcppsId: string, approved: boolean): Promise<DocumentApprovalResult> {
    const q = new URLSearchParams({ vcpps_id: vcppsId })
    return this.request(`/${encodeURIComponent(docId)}/ai-approval?${q.toString()}`, {
      method: 'POST',
      body: JSON.stringify({ approvedForAi: approved })
    }, this.documentsUrl)
  }

  private headers(): Record<string, string> {
    const extra = typeof this.customHeaders === 'function' ? this.customHeaders() : (this.customHeaders ?? {})
    return { 'content-type': 'application/json', accept: 'application/json', ...extra }
  }

  private async request<T>(path: string, init: RequestInit = {}, baseUrl: string = this.baseUrl): Promise<T> {
    const response = await this.fetchImpl(`${baseUrl}${path}`, {
      ...init,
      credentials: init.credentials ?? this.credentials,
      headers: { ...this.headers(), ...(init.headers ?? {}) }
    })
    if (!response.ok) {
      const contentType = response.headers.get('content-type') ?? ''
      let detail = response.statusText
      try {
        if (contentType.includes('application/json')) {
          const body = await response.json() as { detail?: unknown; message?: string; correlation_id?: string }
          const value = body.detail ?? body.message ?? body
          detail = typeof value === 'string' ? value : JSON.stringify(value)
          if (body.correlation_id) detail += ` (correlation ${body.correlation_id})`
        } else {
          detail = await response.text()
        }
      } catch {
        // Keep status text if the parent app/proxy returned a non-readable body.
      }
      throw new Error(`Workbench API ${response.status}: ${detail}`)
    }
    if (response.status === 204) return undefined as T
    return response.json() as Promise<T>
  }
}
