const mongoose = require('mongoose');

const TEMPLATE_STATUSES = ['active', 'inactive'];

const industryUseCaseTemplateSchema = new mongoose.Schema(
  {
    templateId: { type: String, required: true, unique: true, index: true },
    displayName: { type: String, required: true },
    sourceCompanyId: { type: String, required: true, index: true },
    sourceSimulationId: { type: String, required: true, unique: true, index: true },
    sourceSimulationSMID: { type: String, default: '' },
    sourceSimulationName: { type: String, default: '' },
    version: { type: String, default: '1.0' },
    status: { type: String, enum: TEMPLATE_STATUSES, default: 'active', index: true },
    summary: { type: String, default: '' },
    defaultStartRoute: { type: String, default: '' },
    provisionedHtml: { type: String, default: '' },
    canDoHtml: { type: String, default: '' },
    lockedHtml: { type: String, default: '' },
    videoUrl: { type: String, default: '' },
    sortOrder: { type: Number, default: 0 },
    markedBy: { type: String, default: '' },
    markedAt: { type: Date },
    /** Anonymous public starter catalog (documents feature); independent from status active/inactive. */
    starterPublication: {
      type: String,
      enum: ['draft', 'published', 'archived'],
      default: 'draft',
      index: true,
    },
    starterPublishedAt: { type: Date, default: null },
  },
  { timestamps: true }
);

industryUseCaseTemplateSchema.index({ status: 1, sortOrder: 1, displayName: 1 });

module.exports = mongoose.model(
  'IndustryUseCaseTemplate',
  industryUseCaseTemplateSchema,
  'industry_use_case_templates'
);
module.exports.TEMPLATE_STATUSES = TEMPLATE_STATUSES;
