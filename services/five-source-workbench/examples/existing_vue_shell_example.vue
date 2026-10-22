<script setup lang="ts">
import { computed } from 'vue'
import {
  FiveSourceWorkbench,
  WorkbenchApi,
  type ActorContext,
  type ContextSpine
} from '../frontend/src/modules/five-source-workbench'

// Replace these sample computed values with EXISTING stores/composables in the
// deployed Intelligence Layer. Do not create duplicate auth/tenant stores.
const selectedContext = computed<ContextSpine>(() => ({
  tenant_id: 'replace-from-existing-tenant-store',
  vcpps_id: 'replace-from-existing-vcpps-store'
}))
const currentActor = computed<ActorContext>(() => ({
  user_id: 'replace-from-existing-identity-store',
  roles: []
}))

const workbenchApi = new WorkbenchApi({
  baseUrl: '/api/intelligence',
  credentials: 'same-origin'
})
</script>

<template>
  <!-- Keep the existing header/sidebar/router-view shell around this component. -->
  <FiveSourceWorkbench
    :api="workbenchApi"
    :initial-context="selectedContext"
    :actor="currentActor"
    :config="{
      showContextRail: false,
      allowAdminPolicyMutation: false
    }"
  />
</template>
