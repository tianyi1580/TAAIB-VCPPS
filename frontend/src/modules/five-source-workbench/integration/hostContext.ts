import type { ModelingContextContract } from '../../../types'
import type { PlatformSession } from '../../../composables/usePlatformSession'
import type { ActorContext, ContextSpine } from '../types'

export function hostContext(session: PlatformSession | null, workflow: ModelingContextContract | null): {
  context: ContextSpine; actor: ActorContext; blockedReason: string | null; workflowKey: string
} {
  const tenant = session?.tenantId?.trim() ?? ''
  const context: ContextSpine = {
    tenant_id: tenant,
    vcpps_id: workflow?.vcppsId?.trim() ?? '',
    run_id: workflow?.runId?.trim() || undefined,
    time_window: { start: workflow?.timeRangeStartUtc, end: workflow?.timeRangeEndUtc },
  }
  // Display-only identity. The server resolves actor/roles from the authenticated request;
  // the Admin role here only decides whether the approve action is offered.
  const actor: ActorContext = {
    user_id: session?.userId ?? undefined,
    display_name: session?.userName ?? session?.userUsername ?? undefined,
    roles: session?.role === 'Admin' && session.tenantSource === 'vcpps_api_subscription_tenant' ? ['Admin'] : [],
  }
  let blockedReason: string | null = null
  if (!session?.authenticated || !tenant || !['vcpps_api_subscription_tenant', 'vcpps_api_company', 'token_claim'].includes(session.tenantSource ?? '')) {
    blockedReason = 'Your platform session could not be verified. Reopen Guided Workflow to refresh your session.'
  } else if (!workflow || workflow.tenantId !== tenant) {
    blockedReason = 'Complete Guided Workflow for your signed-in organization before using the workbench.'
  } else {
    const start = Date.parse(workflow.timeRangeStartUtc)
    const end = Date.parse(workflow.timeRangeEndUtc)
    const modelsSelected = Boolean(workflow.selectedDescriptiveModels?.length || workflow.agenticEnabled || workflow.modelingTypeId)
    const skusSelected = workflow.skuMode === 'all' || Boolean(workflow.sku?.trim() || workflow.skuValues?.length || workflow.targetSkus?.length)
    if (!context.vcpps_id || !workflow.runId?.trim() || !modelsSelected || !workflow.modelingGoals?.length ||
        !workflow.streamId?.trim() || !workflow.horizon?.trim() || !skusSelected ||
        !Number.isFinite(start) || !Number.isFinite(end) || start >= end) {
      blockedReason = 'Complete and save Guided Workflow Steps 1–7 before using the workbench.'
    }
  }
  return { context, actor, blockedReason, workflowKey: JSON.stringify([session?.userId, workflow]) }
}
