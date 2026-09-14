const mongoose = require('mongoose');

const platformContentRevisionSchema = new mongoose.Schema(
  {
    publishedVersion: { type: Number, required: true, index: true },
    subject: { type: String, required: true, index: true },
    slug: { type: String, default: '' },
    actorEmail: { type: String, required: true },
    actorRole: { type: String },
    snapshot: { type: mongoose.Schema.Types.Mixed, required: true },
  },
  { timestamps: true },
);

platformContentRevisionSchema.index({ createdAt: -1 });

module.exports = mongoose.model(
  'PlatformContentRevision',
  platformContentRevisionSchema,
  'platform_content_revisions',
);
