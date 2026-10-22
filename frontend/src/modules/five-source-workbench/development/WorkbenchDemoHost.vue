<script setup lang="ts">
import FiveSourceWorkbench from '../FiveSourceWorkbench.vue'
import { DEMO_ACTOR, DEMO_CONTEXT, DemoWorkbenchApi } from './DemoWorkbenchApi'

const api = new DemoWorkbenchApi()
const config = {
  title: 'Five-Source Adapter Workbench',
  subtitle: 'Local UI fixture — mirrors the approved enterprise workbench concept without production dependencies',
  contextOptions: {
    tenants: ['GlobalManufacturing'],
    sites: ['Riverside'],
    plants: ['Plant A – Assembly'],
    vcpps: ['Line A Digital Twin'],
    aasPaths: ['/AAS/LineA/Station3'],
    timePresets: ['Last 30 minutes', 'Last 4 hours', 'Last 24 hours', 'Last 7 days']
  },
  reality: {
    plantMetrics: [
      { label: 'OEE', value: '87.4%', tone: 'positive' as const },
      { label: 'Total Output', value: '12,428' },
      { label: 'Active Alarms', value: 3, tone: 'danger' as const }
    ],
    businessMetrics: [
      { label: 'Open Orders', value: '1,284' },
      { label: 'On-Time Delivery', value: '96.1%', tone: 'positive' as const },
      { label: 'Inventory Turns', value: '8.4' }
    ]
  },
  defaultQuestion: 'Why is the selected motor showing abnormal current, and are customer commitments at risk?',
  allowAdminPolicyMutation: true
}
</script>

<template>
  <FiveSourceWorkbench :api="api" :initial-context="DEMO_CONTEXT" :actor="DEMO_ACTOR" :config="config" />
</template>
