import { ref, watch } from 'vue'
import { fetchDashboard } from '../api/dashboard'
import type { DashboardResponse, ModelingContextContract } from '../types'

export function useDashboardData(context: { value: ModelingContextContract | null }) {
  const data = ref<DashboardResponse | null>(null)
  const loading = ref(false)
  const error = ref<string | null>(null)
  const activeRunId = ref<string>('')
  let latestRequestToken = 0
  let pollTimer: ReturnType<typeof setTimeout> | null = null

  function clearPoll() {
    if (pollTimer) {
      clearTimeout(pollTimer)
      pollTimer = null
    }
  }

  function isComputeInProgress(nextData: DashboardResponse): boolean {
    return Boolean(nextData.meta?.run_compute_in_progress)
  }

  function contextSignature(): string {
    const ctx = context.value
    if (!ctx) return ''
    const skuValues = ctx.skuValues?.length ? ctx.skuValues.join(',') : ''
    const selectedDescriptiveModels = ctx.selectedDescriptiveModels?.length
      ? ctx.selectedDescriptiveModels.join(',')
      : ''
    const scopeAreas = ctx.workflowScope?.selectedProcessAreaIds?.join(',') ?? ''
    const scopeMachines = ctx.workflowScope?.selectedMachineIds?.join(',') ?? ''
    const scopeMachineKeys = ctx.workflowScope?.selectedMachineScopeKeys?.join(',') ?? ''
    const focusedMachine = ctx.workflowScope?.focusedMachineId ?? ''
    const focusedMachineScopeKey = ctx.workflowScope?.focusedMachineScopeKey ?? ''
    const scopeAppliedAt = ctx.workflowScope?.appliedAt ?? ''
    return [
      ctx.tenantId,
      ctx.vcppsId,
      ctx.streamId,
      ctx.horizon,
      ctx.sku,
      ctx.skuMode ?? 'single',
      skuValues,
      selectedDescriptiveModels,
      scopeAreas,
      scopeMachines,
      scopeMachineKeys,
      focusedMachine,
      focusedMachineScopeKey,
      scopeAppliedAt,
      ctx.runId,
    ].join('|')
  }

  async function load(forceRefresh = false) {
    if (!context.value) {
      data.value = null
      activeRunId.value = ''
      return
    }

    const currentRunId = context.value.runId || ''
    if (!currentRunId) {
      data.value = null
      error.value = 'Missing run context. Please submit Step-0 again.'
      activeRunId.value = ''
      return
    }

    const requestToken = ++latestRequestToken
    clearPoll()
    // A background poll must not flip the chart back to "Building forecast..."
    // or remount the health and behavior panels.
    const quietPoll = !forceRefresh && Boolean(data.value)
    if (!quietPoll) {
      loading.value = true
      error.value = null
    }
    try {
      const skuValues = context.value.skuValues?.length
        ? context.value.skuValues.join(',')
        : (context.value.sku ? context.value.sku : '')
      const selectedDescriptiveModels = context.value.selectedDescriptiveModels?.length
        ? context.value.selectedDescriptiveModels.join(',')
        : ''
      const params = {
        tenantId: context.value.tenantId,
        vcppsId: context.value.vcppsId,
        streamId: context.value.streamId,
        horizon: context.value.horizon,
        sku: context.value.sku,
        ...(context.value.workflowScope?.selectedProcessAreaIds?.length
          ? { workflowProcessAreaIds: context.value.workflowScope.selectedProcessAreaIds.join(',') }
          : {}),
        ...(context.value.workflowScope?.selectedMachineIds?.length
          ? { workflowMachineIds: context.value.workflowScope.selectedMachineIds.join(',') }
          : {}),
        ...(context.value.workflowScope?.selectedMachineScopeKeys?.length
          ? { workflowMachineScopeKeys: context.value.workflowScope.selectedMachineScopeKeys.join(',') }
          : {}),
        ...(context.value.workflowScope?.focusedMachineId
          ? { workflowFocusedMachineId: context.value.workflowScope.focusedMachineId }
          : {}),
        ...(context.value.workflowScope?.focusedMachineScopeKey
          ? { workflowFocusedMachineScopeKey: context.value.workflowScope.focusedMachineScopeKey }
          : {}),
        ...(context.value.workflowScope?.appliedAt
          ? { workflowScopeAppliedAt: context.value.workflowScope.appliedAt }
          : {}),
        skuMode: context.value.skuMode ?? 'single',
        skuValues,
        ...(selectedDescriptiveModels ? { selectedDescriptiveModels } : {}),
        runId: context.value.runId,
        ...(forceRefresh ? { refresh: 'true', cacheBust: String(Date.now()) } : {}),
      }
      let nextData = await fetchDashboard(params)
      const shouldForceRecompute =
        !forceRefresh
        && !isComputeInProgress(nextData)
        && !nextData.meta?.run_compute_terminal
        && (
          (
            Array.isArray(nextData.kpis)
            && nextData.kpis.length === 0
            && Boolean(nextData.meta?.run_compute_fallback)
          )
          || (
            Boolean(nextData.meta?.served_from_previous_successful_run)
            && String(nextData.meta?.active_run_id ?? '') === currentRunId
          )
        )

      // If first load falls back without KPI/model outputs, force one recompute pass.
      if (shouldForceRecompute) {
        nextData = await fetchDashboard({
          ...params,
          refresh: 'true',
          cacheBust: String(Date.now()),
        })
      }
      if (requestToken !== latestRequestToken) {
        return
      }
      if ((context.value?.runId || '') !== currentRunId) {
        return
      }
      const keepVisibleForecast = Boolean(
        isComputeInProgress(nextData)
        && data.value?.forecast?.points?.length
        && !nextData.forecast?.points?.length
      )
      const keepHeldPartial = Boolean(
        isComputeInProgress(nextData)
        && data.value?.meta?.run_compute_partial
        && !nextData.meta?.run_compute_partial
      )
      if (keepHeldPartial && data.value) {
        data.value = {
          ...data.value,
          meta: {
            ...data.value.meta,
            run_compute_in_progress: true,
            run_compute_partial: true,
            run_compute_stage: nextData.meta?.run_compute_stage ?? data.value.meta?.run_compute_stage,
            run_compute_status: nextData.meta?.run_compute_status ?? data.value.meta?.run_compute_status,
          },
        }
      } else if (!keepVisibleForecast) {
        data.value = nextData
      }
      activeRunId.value = currentRunId
      error.value = null
      if (isComputeInProgress(nextData) || keepVisibleForecast || keepHeldPartial) {
        pollTimer = setTimeout(() => {
          if ((context.value?.runId || '') === currentRunId) {
            void load(false)
          }
        }, 4000)
      }
    } catch (e) {
      if (requestToken !== latestRequestToken) {
        return
      }
      activeRunId.value = currentRunId
      const keepChart = Boolean(data.value)
      if (!keepChart) {
        error.value = e instanceof Error ? e.message : 'Failed to load dashboard'
      }
      // A 504 on a later poll must leave the chart that already rendered.
      if (data.value?.meta?.run_compute_in_progress) {
        pollTimer = setTimeout(() => {
          if ((context.value?.runId || '') === currentRunId) {
            void load(false)
          }
        }, 4000)
      }
    } finally {
      if (requestToken === latestRequestToken) {
        loading.value = false
      }
    }
  }

  watch(
    () => contextSignature(),
    (signature) => {
      if (!signature) {
        clearPoll()
        data.value = null
        error.value = null
        activeRunId.value = ''
        return
      }

      const nextRunId = context.value?.runId || ''
      if (activeRunId.value && nextRunId && activeRunId.value !== nextRunId) {
        // Clear stale dashboard content when Step-0 creates a new run.
        data.value = null
      }
      load()
    },
    { immediate: true }
  )

  return { data, loading, error, refresh: load }
}
