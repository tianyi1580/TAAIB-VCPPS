const mongoose = require('mongoose');

const tenantFeatureProvisioningSchema = new mongoose.Schema(
  {
    tenantId: { type: mongoose.Schema.Types.ObjectId, ref: 'SubscriptionTenant', required: true, index: true },
    companyId: { type: mongoose.Schema.Types.ObjectId, ref: 'Companies', index: true },
    featureKey: { type: String, required: true },
    externalSystem: { type: String, required: true },
    desiredState: { type: String, enum: ['required', 'not_required'], default: 'required' },
    status: { type: String, enum: ['pending', 'provisioned', 'suspended', 'not_required', 'error'], default: 'pending' },
    statusReason: { type: String },
    provisionedAt: { type: Date },
    suspendedAt: { type: Date },
    lastAttemptedAt: { type: Date },
    lastError: { type: String },
    details: { type: mongoose.Schema.Types.Mixed, default: {} },
  },
  { timestamps: true, collection: 'tenant_feature_provisioning' }
);

tenantFeatureProvisioningSchema.index({ tenantId: 1, featureKey: 1 }, { unique: true });

module.exports = mongoose.model('TenantFeatureProvisioning', tenantFeatureProvisioningSchema);
