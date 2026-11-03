<script setup lang="ts">
/** CP05: independent Azure resource inventory + signed private-worker telemetry.
 * This component is read-only. It never talks to Azure directly or accesses credentials.
 */
import { computed, onMounted, onUnmounted, ref } from 'vue'
import { Archive, CircleAlert, Cloud, Database, Gauge, HardDrive, LockKeyhole,
  Network, RefreshCw, Server, ShieldCheck, ShieldQuestion, Timer, WifiOff } from 'lucide-vue-next'
import { useBackupAdminHost } from '../host/bridge'
import type { AzureOperationsReport, BackupSnapshot } from '../types/backup'
import { assessBackupReadiness } from '../services/readiness'
import { formatBytes, formatUtc } from '../services/format'

const props = defineProps<{ snapshot: BackupSnapshot }>()
const host = useBackupAdminHost()
const details = ref<AzureOperationsReport | null>(null)
const loading = ref(false)
const error = ref('')
const refreshed = ref<string | null>(null)
let activeRequest: AbortController | null = null

const statusLabel = computed(() => details.value?.mode === 'SIMULATION' ? 'Simulation only'
  : !details.value ? 'Unavailable' : details.value.agent.state === 'HEALTHY' && details.value.arm.state === 'HEALTHY' ? 'ARM discovery + signed measurements' : 'Partial evidence')
const readiness = computed(() => assessBackupReadiness(props.snapshot, details.value))
const orderedMetrics = computed(() => details.value?.metrics ?? [])
const orderedHealth = computed(() => details.value?.health ?? [])
const evidenceCount = computed(() => details.value?.resources.length ?? 0)
const relativeAge = computed(() => {
  if (!details.value) return 'Not observed'
  const elapsed = Date.now() - new Date(details.value.observedAtUtc).getTime()
  return !Number.isFinite(elapsed) || elapsed < 0 ? 'Invalid timestamp' : `${Math.max(0,Math.round(elapsed/60000))} min ago`
})
function formattedValue(metric: { key: string; value: number; unit: string }) {
  if (metric.unit === 'bytes') return formatBytes(metric.value)
  const amount = metric.value.toLocaleString(undefined, { maximumFractionDigits: 2 })
  return metric.unit === 'USD' ? '$' + amount : `${amount} ${metric.unit}`
}
function good(state: string) { return state === 'HEALTHY' }
function metricIcon(key: string) {
  if (key.includes('nas')) return HardDrive
  if (key.includes('vpn')) return Network
  if (key.includes('wal')) return Database
  if (key.includes('cost')) return Gauge
  if (key.includes('restore')) return ShieldCheck
  return Timer
}
async function refresh() {
  activeRequest?.abort()
  const controller = new AbortController()
  activeRequest = controller
  details.value = null
  error.value = ''
  if (!host.api.getAzureOperations) {
    error.value = 'The host adapter does not yet implement the CP04 Azure operations endpoint.'
    return
  }
  loading.value = true
  try {
    const response = await host.api.getAzureOperations(controller.signal)
    if (!controller.signal.aborted) {
      details.value = response
      refreshed.value = new Date().toISOString()
    }
  } catch (cause) {
    if (!controller.signal.aborted) error.value = 'Current Azure operations report could not be retrieved. No resource or backup health has been inferred.'
  } finally {
    if (activeRequest === controller) { loading.value = false; activeRequest = null }
  }
}
onMounted(() => void refresh())
onUnmounted(() => activeRequest?.abort())
</script>

<template>
  <section class="azure-observability" aria-label="Azure backup operational evidence">
    <header class="az-heading">
      <div class="az-heading-left">
        <div class="az-brand-icon"><Cloud :size="22"/></div>
        <div><span class="az-kicker">AZURE PRIVATE EXTENSION · CP05</span><h2>Live infrastructure & backup telemetry</h2>
          <p>Measured resources and signed private-cloud signals are shown separately. Unknown means unverified.</p></div>
      </div>
      <div class="az-controls"><span class="az-subtle">{{ refreshed ? 'Refreshed '+formatUtc(refreshed) : 'Not refreshed' }}</span>
        <button type="button" class="az-refresh" :disabled="loading" aria-label="Refresh Azure operational evidence" @click="refresh"><RefreshCw :size="15" :class="{'az-spin':loading}"/> Refresh probes</button></div>
    </header>
    <div v-if="loading" class="az-wait" role="status"><RefreshCw class="az-spin" :size="18"/> Checking private backup evidence…</div>
    <div v-if="error" class="az-warning" role="alert"><WifiOff :size="20"/>{{ error }}</div>
    <template v-if="details">
      <div v-if="details.mode==='SIMULATION'" class="az-warning"><CircleAlert :size="20"/> Simulation only. These panels contain no live resource or backup measurements.</div>
      <div class="az-summary-grid">
        <div class="az-stat"><div class="az-stat-title"><Cloud :size="19"/><span>Azure ARM discovery</span></div><div class="az-stat-value" :class="{ 'az-good':good(details.arm.state) }">{{ details.arm.state }}</div><div class="az-stat-note">{{ details.arm.reason }}</div></div>
        <div class="az-stat"><div class="az-stat-title"><ShieldCheck :size="19"/><span>Signed worker signals</span></div><div class="az-stat-value" :class="{ 'az-good':good(details.agent.state) }">{{ details.agent.state }}</div><div class="az-stat-note">{{ details.agent.reason }}</div></div>
        <div class="az-stat"><div class="az-stat-title"><Server :size="19"/><span>Discovered resources</span></div><div class="az-stat-value">{{ evidenceCount }}</div><div class="az-stat-note">Presence only, not operational health</div></div>
        <div class="az-stat"><div class="az-stat-title"><Timer :size="19"/><span>Report issued</span></div><div class="az-stat-value az-small-value">{{ relativeAge }}</div><div class="az-stat-note">{{ statusLabel }}</div></div>
      </div>
      <article class="az-subpanel az-readiness" aria-label="Disaster recovery evidence gates">
        <div class="az-subheading"><div><span class="az-kicker">RECOVERY ACCEPTANCE</span><h3>Deployment readiness — {{ readiness.passed }}/{{ readiness.total }} verified</h3></div>
          <strong :class="'az-gate-summary-'+readiness.state.toLowerCase()">{{ readiness.state === 'PASS' ? 'EVIDENCE PRESENT' : readiness.state === 'FAIL' ? 'BLOCKED' : 'NOT VERIFIED' }}</strong></div>
        <p class="az-readiness-explain">These are advisory evidence gates, not an authorization to deploy or restore. A signed recovery report and Marek/Zayn acceptance are still required.</p>
        <div class="az-gate-grid">
          <div v-for="gate in readiness.gates" :key="gate.id" class="az-gate" :class="'az-gate-'+gate.state.toLowerCase()">
            <span class="az-gate-state">{{ gate.state === 'PASS' ? '✓' : gate.state === 'FAIL' ? '!' : '–' }} {{ gate.state }}</span>
            <strong>{{ gate.label }}</strong><span>{{ gate.detail }}</span><small>Evidence: {{ gate.evidence }}</small>
          </div>
        </div>
      </article>
      <div class="az-detail-grid">
        <article class="az-subpanel">
          <div class="az-subheading"><div><span class="az-kicker">RESOURCE PLANE</span><h3>Discovered backup infrastructure</h3></div><LockKeyhole :size="20"/></div>
          <div v-if="!details.resources.length" class="az-empty"><ShieldQuestion :size="22"/> No allowlisted resources have been independently discovered.</div>
          <div v-else class="az-resource-list"><div v-for="r in details.resources" :key="r.id" class="az-resource">
            <span class="az-resource-icon"><component :is="r.kind.includes('disk') ? HardDrive : r.kind.includes('storage') ? Archive : r.kind.includes('network') ? Network : Server" :size="18"/></span>
            <div><strong>{{ r.name }}</strong><small>{{ r.label }} · {{ r.region }}</small></div><span class="az-resource-state">Discovered</span>
          </div></div>
        </article>
        <article class="az-subpanel">
          <div class="az-subheading"><div><span class="az-kicker">PRIVATE WORKER EVIDENCE</span><h3>Connectivity & process health</h3></div><Network :size="20"/></div>
          <div v-if="!orderedHealth.length" class="az-empty"><ShieldQuestion :size="22"/> No current authenticated private-worker health probes.</div>
          <div v-for="h in orderedHealth" :key="h.id" class="az-health-item"><span>{{ h.label }}</span><span class="az-health-pill" :class="'az-health-'+h.state.toLowerCase()">{{ h.state }}</span></div>
          <div class="az-health-footer">Only probes positively measured and signed by Marek's agent appear here.</div>
        </article>
      </div>
      <article class="az-subpanel">
        <div class="az-subheading"><div><span class="az-kicker">SIGNED METRICS</span><h3>Measured backup performance & capacity</h3></div><Gauge :size="20"/></div>
        <div v-if="!orderedMetrics.length" class="az-empty"><ShieldQuestion :size="22"/> No current signed NAS, WAL, transfer, or recovery metrics. Values are intentionally not filled with zeros.</div>
        <div v-else class="az-metric-grid"><div v-for="m in orderedMetrics" :key="m.key" class="az-metric">
          <div class="az-metric-label"><component :is="metricIcon(m.key)" :size="16"/>{{ m.label }}</div>
          <strong>{{ formattedValue(m) }}</strong><small>{{ m.source.split('_').join(' ').toLowerCase() }} · {{ formatUtc(m.observedAtUtc) }}</small>
        </div></div>
      </article>
      <div v-if="details.issues.length" class="az-issues"><CircleAlert :size="18"/><div><strong>Unverified dependencies</strong><p v-for="(issue,i) in details.issues" :key="i">{{ issue }}</p></div></div>
      <footer class="az-disclaimer">Subscription {{ details.binding.subscriptionId }} · RG {{ details.binding.resourceGroup }} · {{ details.binding.effectiveRegion }}. Azure ARM resource presence does not prove recovery; backup protection requires native source consistency, independent NAS hash, immutable Blob hash and a tested restore.</footer>
    </template>
  </section>
</template>

<style scoped>
.azure-observability{padding:22px 24px;border-radius:18px;border:1px solid var(--backup-border,#dbe3ee);background:linear-gradient(145deg,#fcfeff,#f2f6fb);color:#15263b;box-shadow:0 5px 22px rgba(15,30,55,.06)}
.az-heading,.az-heading-left,.az-controls,.az-stat-title,.az-subheading,.az-health-item,.az-resource,.az-resource-icon,.az-metric-label{display:flex;align-items:center;gap:10px}.az-heading,.az-subheading{justify-content:space-between}.az-heading{align-items:flex-start;gap:16px;flex-wrap:wrap}.az-heading-left{align-items:flex-start;gap:14px;max-width:720px}.az-heading h2{font-size:19px;margin:2px 0 3px;font-weight:740}.az-heading p{font-size:12px;line-height:1.5;color:#596b80;margin:0}.az-brand-icon{background:linear-gradient(135deg,#0d567c,#267aab);color:white;border-radius:12px;min-width:43px;height:43px;display:grid;place-items:center}.az-kicker{font-size:10px;font-weight:800;letter-spacing:1.2px;color:#327497}.az-controls{flex-wrap:wrap;justify-content:flex-end}.az-subtle{font-size:11px;color:#74869b}.az-refresh{border:1px solid #cbd8e5;background:white;border-radius:9px;padding:8px 11px;font-size:12px;color:#173b58;font-weight:700;display:flex;align-items:center;gap:6px;cursor:pointer}.az-refresh:disabled{opacity:.5;cursor:wait}.az-wait,.az-warning,.az-issues,.az-empty{display:flex;gap:10px;align-items:center;padding:13px;border-radius:10px;font-size:12px;line-height:1.45}.az-warning,.az-issues{background:#fff6e9;color:#844b11;margin-top:14px}.az-wait,.az-empty{background:#edf3f8;color:#657b8f}.az-summary-grid{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:11px;margin-top:19px}.az-stat,.az-subpanel{border:1px solid #dfe7f0;background:#fff;border-radius:12px;padding:15px}.az-stat-title{font-size:12px;color:#476176;font-weight:650}.az-stat-value{font-weight:800;font-size:22px;margin-top:11px;color:#a46b13}.az-stat-value.az-good{color:#0f806d}.az-small-value{font-size:18px}.az-stat-note{font-size:11px;color:#718194;line-height:1.35;margin-top:5px}.az-detail-grid{display:grid;grid-template-columns:1.1fr .9fr;gap:12px;margin:13px 0}.az-subheading{margin-bottom:14px;color:#377493}.az-subheading h3{font-size:14px;color:#213950;margin:4px 0 0}.az-resource-list{max-height:245px;overflow:auto}.az-resource{padding:9px 0;border-top:1px solid #eef2f7}.az-resource-icon{width:36px;height:36px;border-radius:9px;justify-content:center;color:#236a91;background:#e8f3fa}.az-resource>div{flex:1;min-width:0}.az-resource strong{display:block;overflow-wrap:anywhere;font-size:12px}.az-resource small{color:#73849a;font-size:11px}.az-resource-state{font-size:10px;padding:4px 7px;border-radius:10px;background:#e7f4fd;color:#31688f}.az-health-item{justify-content:space-between;padding:9px 0;border-bottom:1px solid #edf1f6;font-size:12px}.az-health-pill{font-size:10px;font-weight:750;border-radius:15px;padding:5px 9px;background:#edf1f5;color:#60788c}.az-health-healthy{background:#dcf7ed;color:#087856}.az-health-degraded{background:#fff0d9;color:#9a5717}.az-health-down{background:#fbe2e0;color:#aa3333}.az-health-footer,.az-disclaimer{font-size:11px;line-height:1.6;color:#74869a;margin-top:14px}.az-metric-grid{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:10px}.az-metric{background:#f6f9fc;border:1px solid #ecf0f5;padding:12px;border-radius:10px}.az-metric-label{font-size:11px;color:#51677e;line-height:1.4}.az-metric strong{display:block;font-size:20px;color:#1b506a;margin:7px 0}.az-metric small{font-size:10px;color:#7890a6}.az-issues{align-items:flex-start}.az-issues p{margin:4px 0}.az-spin{animation:azrotate 1.1s linear infinite}@keyframes azrotate{to{transform:rotate(360deg)}}
@media(max-width:1050px){.az-summary-grid{grid-template-columns:repeat(2,minmax(0,1fr))}.az-detail-grid{grid-template-columns:1fr}}@media(max-width:650px){.azure-observability{padding:15px}.az-summary-grid,.az-metric-grid{grid-template-columns:1fr}.az-heading-left{gap:8px}.az-resource-state{display:none}}
.az-readiness{margin:16px 0}.az-readiness-explain{font-size:12px;color:#687c90;margin:9px 0 14px;line-height:1.5}.az-gate-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(220px,1fr));gap:10px}.az-gate{display:flex;flex-direction:column;gap:6px;background:#fff;border:1px solid #d9e2ec;border-left:4px solid #94a3b8;border-radius:10px;padding:13px;min-height:125px;font-size:12px;line-height:1.45;color:#53677b}.az-gate strong{font-size:13px;color:#20354b}.az-gate small{font-size:10px;color:#74869b;margin-top:auto}.az-gate-pass{border-left-color:#168a7b}.az-gate-fail{border-left-color:#cf4939}.az-gate-state{font-size:10px;font-weight:800;letter-spacing:.4px;color:#64748b}.az-gate-pass .az-gate-state,.az-gate-summary-pass{color:#147d71}.az-gate-fail .az-gate-state,.az-gate-summary-fail{color:#c43d31}.az-gate-summary-unverified{color:#936b21}
</style>
