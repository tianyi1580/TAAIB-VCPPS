const mongoose = require('mongoose');

/**
 * Per-tenant Grafana provisioning state machine (deck Phase 1 skeleton).
 */
const grafanaTenantProvisioningSchema = new mongoose.Schema(
  {
    tenantId: { type: mongoose.Schema.Types.ObjectId, ref: 'SubscriptionTenant', required: true, unique: true, index: true },
    companyId: { type: String, required: true, index: true },
    status: {
      type: String,
      enum: ['NOT_PROVISIONED', 'QUEUED', 'PROVISIONING', 'READY', 'FAILED_RETRYABLE', 'SUSPENDED', 'DEPROVISIONED'],
      default: 'NOT_PROVISIONED',
      index: true,
    },
    firstVcppsId: { type: String },
    lastEventId: { type: String },
    grafanaOrgId: { type: String },
    grafanaOrgName: { type: String },
    grafanaTeamId: { type: String },
    grafanaFolderUid: { type: String },
    grafanaDashboardUid: { type: String },
    /** Org-scoped provisioner SA (token stored encrypted in PlatformConfiguration, not here). */
    grafanaServiceAccountId: { type: String },
    grafanaServiceAccountName: { type: String },
    grafanaInfluxDatasourceUid: { type: String },
    /** Per-tenant Timescale schema (same name as Influx DB). */
    timescaleSchema: { type: String },
    /** Grafana Postgres/Timescale datasource uid in the tenant org. */
    grafanaTimescaleDatasourceUid: { type: String },
    /** Grafana Postgres login (taaib_ro_{8hex}). Password lives in PlatformConfiguration. */
    timescaleRoleName: { type: String },
    lastError: { type: String },
    details: { type: mongoose.Schema.Types.Mixed, default: {} },
  },
  { timestamps: true, collection: 'grafana_tenant_provisioning' }
);

module.exports = mongoose.model('GrafanaTenantProvisioning', grafanaTenantProvisioningSchema);
