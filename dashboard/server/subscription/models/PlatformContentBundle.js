const mongoose = require('mongoose');

const platformContentBundleSchema = new mongoose.Schema(
  {
    bundleKey: { type: String, required: true, unique: true, default: 'default', index: true },
    schemaVersion: { type: Number, required: true, default: 1 },
    publishedVersion: { type: Number, required: true, default: 0 },
    draftVersion: { type: Number, required: true, default: 0 },
    published: { type: mongoose.Schema.Types.Mixed, required: true },
    draft: { type: mongoose.Schema.Types.Mixed, required: true },
  },
  { timestamps: true },
);

module.exports = mongoose.model(
  'PlatformContentBundle',
  platformContentBundleSchema,
  'platform_content_bundles',
);
