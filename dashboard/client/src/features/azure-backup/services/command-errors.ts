import { BackupApiError } from './errors'
export function friendlyCommandError(error: unknown): string {
  if (error instanceof BackupApiError) {
    const extra = error.correlationId ? ` Correlation: ${error.correlationId}.` : ''
    switch (error.code) {
      case 'UNAUTHORIZED': return 'The current session is not authorized for this action.' + extra
      case 'AZURE_TARGET_MISMATCH': case 'REGION_NOT_APPROVED': return error.message + extra
      case 'CONFLICT': return 'Another administrator changed the resource. Reload its latest revision.' + extra
      case 'INVALID_REQUEST': return 'The request was rejected by server validation.' + extra
      case 'CONTRACT_MISMATCH': return 'The backup service returned an incompatible response. No success was recorded.' + extra
      case 'TIMEOUT': return 'The command acknowledgement timed out. Review the command history before resubmitting; it may already have been accepted.' + extra
      default: return `Backup administration request could not be completed. ${error.message}` + extra
    }
  }
  return 'The backup administration request failed. Review service logs before retrying.'
}
