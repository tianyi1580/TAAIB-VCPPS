import type { Component } from 'vue'
import FiveSourceWorkbench from '../FiveSourceWorkbench.vue'
import type { WorkbenchApiLike } from '../services/api'
import type { ActorContext, ContextSpine, WorkbenchUiConfig } from '../types'

/**
 * Framework-neutral module descriptor. The current Intelligence Layer can translate
 * this into its existing route/menu registration mechanism without introducing a
 * vue-router dependency into this seed.
 */
export interface FiveSourceWorkbenchModuleDefinition {
  id: 'five-source-adapter-workbench'
  title: string
  routePath: string
  component: Component
  requiredRoles: string[]
  navGroup: string
  props: {
    api?: WorkbenchApiLike
    actor?: ActorContext
    initialContext?: ContextSpine
    config?: WorkbenchUiConfig
  }
}

export function createFiveSourceWorkbenchModule(options: Partial<FiveSourceWorkbenchModuleDefinition['props']> & {
  routePath?: string
  requiredRoles?: string[]
  navGroup?: string
  title?: string
} = {}): FiveSourceWorkbenchModuleDefinition {
  const { routePath, requiredRoles, navGroup, title, ...props } = options
  return {
    id: 'five-source-adapter-workbench',
    title: title ?? 'Five-Source Adapter Workbench',
    routePath: routePath ?? '/intelligence/source-workbench',
    component: FiveSourceWorkbench,
    requiredRoles: requiredRoles ?? [],
    navGroup: navGroup ?? 'Intelligence Layer',
    props
  }
}
