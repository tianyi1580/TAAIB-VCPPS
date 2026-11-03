export class BackupApiError extends Error {
  constructor(message: string, readonly code: string, readonly status?: number, readonly correlationId?: string) {
    super(message); this.name = 'BackupApiError'
  }
}
export function toUserMessage(error: unknown): string {
  if (error instanceof BackupApiError) return `${error.message}${error.correlationId ? ` · Ref ${error.correlationId}` : ''}`
  if (error instanceof DOMException && error.name === 'AbortError') return 'The request was cancelled.'
  return 'Backup information could not be loaded. Try again or contact your Tiemac administrator.'
}
